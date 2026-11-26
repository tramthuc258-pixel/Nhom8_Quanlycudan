import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:homie/core/network/api_client.dart';
import 'package:homie/core/network/api_config.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  tearDown(() => debugDefaultTargetPlatformOverride = null);

  test(
    'configured endpoint or platform default supplies the single Gateway',
    () {
      const configured = String.fromEnvironment('API_BASE_URL');
      const gateway = String.fromEnvironment('GATEWAY_BASE_URL');
      if (configured.isNotEmpty || gateway.isNotEmpty) {
        final expected = configured.isNotEmpty ? configured : gateway;
        expect(ApiConfig.baseUrl, expected.replaceFirst(RegExp(r'/$'), ''));
        return;
      }
      debugDefaultTargetPlatformOverride = TargetPlatform.windows;
      expect(ApiConfig.baseUrl, 'http://localhost:7000/api');
      debugDefaultTargetPlatformOverride = TargetPlatform.android;
      expect(ApiConfig.baseUrl, 'http://10.0.2.2:7000/api');
    },
  );

  test(
    'all public domains route through Gateway with the same bearer',
    () async {
      debugDefaultTargetPlatformOverride = TargetPlatform.windows;
      final requests = <http.Request>[];
      final client = ApiClient(
        baseUrl: ApiConfig.baseUrl,

        client: MockClient((request) async {
          requests.add(request);
          return http.Response('{}', 200);
        }),
      )..accessToken = 'standalone-jwt';
      addTearDown(client.close);
      const paths = [
        '/auth/profile',
        '/apartments',
        '/residence-verification/me',
        '/staff-building-assignments',
        '/audit-logs',
        '/housing',
        '/public/housing',
        '/announcements',
        '/resident-services',
        '/security-incidents',
        '/temporary-stays',
        '/amenities',
        '/invoices',
        '/maintenance-requests',
        '/notifications',
        '/device-installations/me',
      ];
      for (final path in paths) {
        await client.get(path);
      }
      expect(requests, hasLength(paths.length));
      expect(
        requests.every(
          (request) =>
              request.url.host == Uri.parse(ApiConfig.baseUrl).host &&
              request.url.port == Uri.parse(ApiConfig.baseUrl).port &&
              request.url.path.startsWith('/api/') &&
              request.headers['authorization'] == 'Bearer standalone-jwt',
        ),
        isTrue,
      );
    },
  );

  test(
    'multipart uploads and unmatched paths use the same configured Gateway',
    () async {
      debugDefaultTargetPlatformOverride = TargetPlatform.windows;
      final requests = <http.Request>[];
      final client = ApiClient(
        baseUrl: ApiConfig.baseUrl,

        client: MockClient((request) async {
          requests.add(request);
          return http.Response(jsonEncode({'storagePath': 'fixture'}), 200);
        }),
      )..accessToken = 'upload-jwt';
      addTearDown(client.close);
      await client.uploadFile(
        '/storage/upload',
        bytes: utf8.encode('fixture'),
        fileName: 'fixture.txt',
        fieldName: 'file',
        mimeType: 'text/plain',
        fields: {'folder': 'housing'},
      );
      await client.get('/payments/vnpay/return');
      await client.get('/notifications-archive');
      expect(
        requests.first.url.toString(),
        '${ApiConfig.baseUrl}/storage/upload',
      );
      expect(
        requests.first.headers['content-type'],
        startsWith('multipart/form-data;'),
      );
      expect(requests.first.headers['authorization'], 'Bearer upload-jwt');
      expect(
        requests.map((request) => request.url.port),
        everyElement(Uri.parse(ApiConfig.baseUrl).port),
      );
      expect(requests[1].url.path, '/api/payments/vnpay/return');
      expect(requests[2].url.path, '/api/notifications-archive');
    },
  );
}
