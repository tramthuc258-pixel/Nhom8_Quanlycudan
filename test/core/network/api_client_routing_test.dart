import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:homie/core/network/api_client.dart';
import 'package:homie/core/network/api_exception.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  test(
    'all feature reads and writes use one Gateway and the current JWT',
    () async {
      final sent = <http.Request>[];
      final client = ApiClient(
        baseUrl: 'http://gateway:7000/api',
        client: MockClient((request) async {
          sent.add(request);
          return http.Response('{}', 200);
        }),
      )..accessToken = 'shared-jwt';
      addTearDown(client.close);
      for (final path in [
        '/security-incidents',
        '/temporary-stays',
        '/amenities',
        '/maintenance-requests',
        '/notifications',
        '/invoices',
        '/resident-services/catalog',
      ]) {
        await client.get(path);
      }
      await client.post('/amenities/bookings', body: {'attendeeCount': 4});
      await client.patch(
        '/maintenance-requests/id/status',
        body: {'status': 'IN_PROGRESS'},
      );
      expect(
        sent.every(
          (request) =>
              request.url.host == 'gateway' &&
              request.url.port == 7000 &&
              request.url.path.startsWith('/api/') &&
              request.headers['authorization'] == 'Bearer shared-jwt',
        ),
        isTrue,
      );
      expect(jsonDecode(sent.last.body), {'status': 'IN_PROGRESS'});
    },
  );

  test('authentication and profile stay on the same Gateway', () async {
    final sent = <Uri>[];
    final client = ApiClient(
      baseUrl: 'http://gateway:7000/api',
      client: MockClient((request) async {
        sent.add(request.url);
        return http.Response('{}', 200);
      }),
    );
    addTearDown(client.close);
    await client.post('/auth/login', body: {'email': 'resident@example.test'});
    await client.post('/auth/refresh', body: {'refreshToken': 'fixture'});
    await client.get('/auth/profile');
    await client.post('/auth/change-password', body: {});
    expect(
      sent.every(
        (uri) => uri.toString().startsWith('http://gateway:7000/api/auth/'),
      ),
      isTrue,
    );
  });

  test('concurrent unauthorized responses share one token refresh', () async {
    var refreshes = 0;
    final client = ApiClient(
      baseUrl: 'http://gateway:7000/api',
      client: MockClient(
        (request) async => http.Response(
          '{}',
          request.headers['authorization'] == 'Bearer fresh' ? 200 : 401,
        ),
      ),
    )..accessToken = 'expired';
    addTearDown(client.close);
    client.refreshAccessToken = () async {
      refreshes++;
      await Future<void>.delayed(Duration.zero);
      client.accessToken = 'fresh';
      return true;
    };
    await Future.wait([
      client.get('/apartments'),
      client.get('/maintenance-requests'),
    ]);
    expect(refreshes, 1);
  });

  test(
    'refresh retries the original protected route through Gateway',
    () async {
      final sent = <String>[];
      final client = ApiClient(
        baseUrl: 'http://gateway:7000/api',
        client: MockClient((request) async {
          sent.add(request.url.toString());
          if (request.url.path == '/api/auth/refresh') {
            return http.Response('{"accessToken":"fresh"}', 200);
          }
          return http.Response(
            '{}',
            request.headers['authorization'] == 'Bearer fresh' ? 200 : 401,
          );
        }),
      )..accessToken = 'expired';
      addTearDown(client.close);
      client.refreshAccessToken = () async {
        final response = await client.post(
          '/auth/refresh',
          retryOnUnauthorized: false,
        );
        client.accessToken = response['accessToken'] as String;
        return true;
      };
      await client.get('/maintenance-requests');
      expect(sent, [
        'http://gateway:7000/api/maintenance-requests',
        'http://gateway:7000/api/auth/refresh',
        'http://gateway:7000/api/maintenance-requests',
      ]);
    },
  );

  test('an old 401 cannot repeat a write as a newly signed in user', () async {
    final response = Completer<http.Response>();
    var writes = 0;
    final client = ApiClient(
      baseUrl: 'http://gateway:7000/api',
      client: MockClient((request) async {
        writes++;
        return response.future;
      }),
    )..accessToken = 'user-a';
    addTearDown(client.close);
    final pending = client.post(
      '/resident-services/requests',
      body: {'note': 'User A request'},
    );
    final rejected = expectLater(pending, throwsA(isA<ApiException>()));
    client.invalidateSession();
    client.accessToken = 'user-b';
    response.complete(http.Response('{}', 401));
    await rejected;
    expect(writes, 1);
    expect(client.accessToken, 'user-b');
  });

  test('upload refreshes an expired JWT and retains the selected file and category', () async {
    final requests = <http.Request>[];
    var refreshes = 0;
    final client = ApiClient(
      baseUrl: 'http://gateway:7000/api',
      client: MockClient((request) async {
        requests.add(request);
        return request.headers['authorization'] == 'Bearer fresh'
            ? http.Response('{"url":"https://storage.test/signed-file"}', 201)
            : http.Response('{}', 401);
      }),
    )..accessToken = 'expired';
    addTearDown(client.close);
    client.refreshAccessToken = () async {
      refreshes++;
      client.accessToken = 'fresh';
      return true;
    };
    final result = await client.uploadFile(
      '/storage/upload',
      bytes: [1, 2, 3],
      fileName: 'evidence.png',
      fieldName: 'file',
      mimeType: 'image/png',
      fields: {'category': 'maintenance'},
    );
    expect(result['url'], 'https://storage.test/signed-file');
    expect(refreshes, 1);
    expect(requests, hasLength(2));
    expect(requests.map((request) => request.headers['authorization']), [
      'Bearer expired',
      'Bearer fresh',
    ]);
    for (final request in requests) {
      expect(request.url.toString(), 'http://gateway:7000/api/storage/upload');
      expect(request.body, contains('filename="evidence.png"'));
      expect(request.body, contains('maintenance'));
      expect(request.body, contains(String.fromCharCodes([1, 2, 3])));
    }
  });

  test(
    'an upload from an old session cannot be repeated under another account',
    () async {
      final response = Completer<http.Response>();
      var writes = 0;
      final client = ApiClient(
        baseUrl: 'http://gateway:7000/api',
        client: MockClient((request) {
          writes++;
          return response.future;
        }),
      )..accessToken = 'user-a';
      addTearDown(client.close);
      final pending = client.uploadFile(
        '/storage/upload',
        bytes: [1],
        fileName: 'evidence.png',
        fieldName: 'file',
        mimeType: 'image/png',
      );
      final rejected = expectLater(pending, throwsA(isA<ApiException>()));
      client.invalidateSession();
      client.accessToken = 'user-b';
      response.complete(http.Response('{}', 401));
      await rejected;
      expect(writes, 1);
      expect(client.accessToken, 'user-b');
    },
  );

  test('a storage failure does not automatically resend an upload', () async {
    var writes = 0;
    var refreshes = 0;
    final client = ApiClient(
      baseUrl: 'http://gateway:7000/api',
      client: MockClient((_) async {
        writes++;
        return http.Response('{}', 503);
      }),
    );
    addTearDown(client.close);
    client.refreshAccessToken = () async {
      refreshes++;
      return true;
    };
    await expectLater(
      client.uploadFile(
        '/storage/upload',
        bytes: [1],
        fileName: 'evidence.png',
        fieldName: 'file',
        mimeType: 'image/png',
      ),
      throwsA(isA<ApiException>()),
    );
    expect(writes, 1);
    expect(refreshes, 0);
  });

  test(
    'data from the previous account is discarded after changing accounts',
    () async {
      final response = Completer<http.Response>();
      final client = ApiClient(
        baseUrl: 'http://gateway:7000/api',
        client: MockClient((_) => response.future),
      )..accessToken = 'user-a';
      addTearDown(client.close);
      final pending = client.get('/invoices');
      final rejected = expectLater(pending, throwsA(isA<ApiException>()));
      client.invalidateSession();
      client.accessToken = 'user-b';
      response.complete(http.Response('{"items":[{"owner":"user-a"}]}', 200));
      await rejected;
    },
  );

  test('Gateway failure never sends the write to a retired backend', () async {
    final hosts = <String>[];
    final client = ApiClient(
      baseUrl: 'http://gateway:7000/api',
      client: MockClient((request) async {
        hosts.add(request.url.host);
        return http.Response('{"message":"Service unavailable"}', 503);
      }),
    );
    addTearDown(client.close);
    await expectLater(
      client.post('/maintenance-requests'),
      throwsA(isA<ApiException>()),
    );
    expect(hosts, ['gateway']);
  });
}
