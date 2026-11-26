import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:homie/core/network/api_client.dart';
import 'package:homie/core/network/api_config.dart';
import 'package:homie/core/network/api_exception.dart';
import 'package:homie/features/audit_logs/services/audit_log_api_data_source.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _entry = <String, Object?>{
  'id': 'audit-event',
  'action': 'POST',
  'resource': 'housing',
  'path': '/api/housing/listings',
  'statusCode': 201,
  'targetId': 'listing',
  'createdAt': '2026-11-18T03:04:05.123Z',
  'actor': {
    'id': 'admin',
    'fullName': 'Fixture Admin',
    'email': 'admin@example.test',
  },
  'metadata': {
    'input': {
      'details': [
        {'password': '[REDACTED]', 'count': 2},
      ],
    },
    'origin': 'api-gateway',
  },
};

void main() {
  test(
    'Audit Gateway preserves JWT, encoded filters and complete log fields',
    () async {
      final sent = <http.Request>[];
      final client = ApiClient(
        baseUrl: ApiConfig.baseUrl,

        client: MockClient((request) async {
          sent.add(request);
          return http.Response(
            jsonEncode({
              'items': [
                _entry,
                {
                  ..._entry,
                  'id': 'denied-event',
                  'statusCode': 403,
                  'targetId': null,
                },
                {
                  ..._entry,
                  'id': 'unknown-event',
                  'statusCode': 0,
                  'targetId': null,
                  'metadata': {'outcome': 'unknown'},
                },
              ],
            }),
            200,
          );
        }),
      )..accessToken = 'shared-jwt';
      addTearDown(client.close);

      final entries = await AuditLogApiDataSource(
        client,
      ).findAll(action: 'POST & PATCH', resource: 'nhà ở/leases?x=1&limit=1+2');
      expect(sent.single.method, 'GET');
      expect(
        sent.single.url.toString().startsWith(
          '${ApiConfig.baseUrl}/audit-logs?',
        ),
        isTrue,
      );
      expect(sent.single.url.queryParameters, {
        'action': 'POST & PATCH',
        'resource': 'nhà ở/leases?x=1&limit=1+2',
        'limit': '150',
      });
      expect(sent.single.headers['authorization'], 'Bearer shared-jwt');
      final entry = entries.first;
      expect(entry.id, 'audit-event');
      expect(entry.action, 'POST');
      expect(entry.resource, 'housing');
      expect(entry.path, '/api/housing/listings');
      expect(entry.statusCode, 201);
      expect(entry.succeeded, isTrue);
      expect(entry.failed, isFalse);
      expect(entry.outcomeUnknown, isFalse);
      expect(entry.outcomeLabel, 'Thành công');
      expect(entry.targetId, 'listing');
      expect(entry.createdAt, DateTime.utc(2026, 11, 18, 3, 4, 5, 123));
      expect(entry.actor.id, 'admin');
      expect(entry.actor.fullName, 'Fixture Admin');
      expect(entry.actor.email, 'admin@example.test');
      expect(entry.metadata, _entry['metadata']);
      expect(entries[1].targetId, isNull);
      expect(entries[1].succeeded, isFalse);
      expect(entries[1].failed, isTrue);
      expect(entries[1].outcomeLabel, 'Không thành công');
      expect(entries[2].statusCode, 0);
      expect(entries[2].targetId, isNull);
      expect(entries[2].succeeded, isFalse);
      expect(entries[2].failed, isFalse);
      expect(entries[2].outcomeUnknown, isTrue);
      expect(entries[2].outcomeLabel, 'Chưa rõ kết quả');
      expect(entries[2].metadata['outcome'], 'unknown');
    },
  );

  test(
    'Audit Gateway supports actor, UTC date range and custom result limit',
    () async {
      late http.Request sent;
      final client = ApiClient(
        baseUrl: ApiConfig.baseUrl,

        client: MockClient((request) async {
          sent = request;
          return http.Response('{"items":[]}', 200);
        }),
      )..accessToken = 'shared-jwt';
      addTearDown(client.close);

      final entries = await AuditLogApiDataSource(client).findAll(
        action: 'PATCH',
        resource: 'staff-building-assignments',
        actorId: 'actor&resource=other',
        from: DateTime.parse('2026-11-18T07:30:00+07:00'),
        to: DateTime.parse('2026-11-19T00:00:00-04:00'),
        limit: 200,
      );
      expect(entries, isEmpty);
      expect(sent.url.path, '/api/audit-logs');
      expect(sent.headers['authorization'], 'Bearer shared-jwt');
      expect(sent.url.queryParameters, {
        'action': 'PATCH',
        'resource': 'staff-building-assignments',
        'actorId': 'actor&resource=other',
        'from': '2026-11-18T00:30:00.000Z',
        'to': '2026-11-19T04:00:00.000Z',
        'limit': '200',
      });
    },
  );

  test(
    'Audit empty filters retain defaults and adjacent paths stay on Gateway',
    () async {
      final sent = <http.Request>[];
      final client = ApiClient(
        baseUrl: ApiConfig.baseUrl,

        client: MockClient((request) async {
          sent.add(request);
          return http.Response('{"items":[]}', 200);
        }),
      )..accessToken = 'shared-jwt';
      addTearDown(client.close);

      await AuditLogApiDataSource(client)
          .findAll(action: '', resource: '', actorId: '');
      expect(sent.last.url.path, '/api/audit-logs');
      expect(sent.last.url.queryParameters, {'limit': '150'});
      await client.get('/audit-logs');
      expect(sent.last.url.path, '/api/audit-logs');

      for (final path in ['/audit-logs-archive', '/audit-log']) {
        await client.get(path);
        expect(sent.last.url.toString(), '${ApiConfig.baseUrl}$path');
      }
      expect(
        sent.every(
          (request) => request.headers['authorization'] == 'Bearer shared-jwt',
        ),
        isTrue,
      );
    },
  );

  for (final status in [401, 403, 503]) {
    test('Audit $status propagates without retrying another origin', () async {
      final sent = <Uri>[];
      final client = ApiClient(
        baseUrl: ApiConfig.baseUrl,

        client: MockClient((request) async {
          sent.add(request.url);
          return http.Response(
            jsonEncode({'message': 'Fixture audit error $status'}),
            status,
          );
        }),
      )..accessToken = 'shared-jwt';
      addTearDown(client.close);

      await expectLater(
        AuditLogApiDataSource(client).findAll(),
        throwsA(
          isA<ApiException>()
              .having((error) => error.statusCode, 'statusCode', status)
              .having(
                (error) => error.message,
                'message',
                'Fixture audit error $status',
              ),
        ),
      );
      expect(sent, [Uri.parse('${ApiConfig.baseUrl}/audit-logs?limit=150')]);
    });
  }

  test(
    'Audit rejects limits outside the API range before sending a request',
    () async {
      var requestCount = 0;
      final client = ApiClient(
        baseUrl: ApiConfig.baseUrl,

        client: MockClient((request) async {
          requestCount++;
          return http.Response('{"items":[]}', 200);
        }),
      );
      addTearDown(client.close);
      final source = AuditLogApiDataSource(client);

      for (final limit in [0, -1, 201]) {
        await expectLater(source.findAll(limit: limit), throwsRangeError);
      }
      expect(requestCount, 0);
    },
  );
}
