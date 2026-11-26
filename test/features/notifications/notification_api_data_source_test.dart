import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:homie/core/network/api_client.dart';
import 'package:homie/features/notifications/models/app_notification.dart';
import 'package:homie/features/notifications/services/notification_api_data_source.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  test('đọc và đánh dấu thông báo qua API', () async {
    final item = <String, Object?>{
      'id': '11111111-1111-4111-8111-111111111111',
      'userId': '22222222-2222-4222-8222-222222222222',
      'title': 'Hóa đơn mới',
      'message': 'Hóa đơn tháng 10 đã được phát hành.',
      'type': 'invoice',
      'referenceType': 'invoice',
      'referenceId': '33333333-3333-4333-8333-333333333333',
      'readAt': null,
      'isRead': false,
      'createdAt': '2026-10-22T00:00:00.000Z',
    };
    var patchCount = 0;
    final client = ApiClient(
      baseUrl: 'http://gateway:7000/api',
      client: MockClient((request) async {
        if (request.method == 'GET') {
          return http.Response(
            jsonEncode({
              'items': [item],
              'unreadCount': 1,
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        patchCount++;
        return http.Response(
          jsonEncode({'success': true}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }),
    )..accessToken = 'jwt-test';
    addTearDown(client.close);
    final source = NotificationApiDataSource(client);

    final notifications = await source.getForUser(item['userId']! as String);
    expect(notifications.single.type, AppNotificationType.invoice);
    expect(notifications.single.isRead, isFalse);
    expect(notifications.single.referenceType, 'invoice');
    expect(
      notifications.single.referenceId,
      '33333333-3333-4333-8333-333333333333',
    );
    expect(notifications.single.readAt, isNull);
    await source.markAsRead(item['id']! as String);
    await source.markAllAsRead(item['userId']! as String);
    expect(patchCount, 2);
  });

  test(
    'push ID cũ và ID inbox mới đều đánh dấu đọc tại cùng Gateway',
    () async {
      final requests = <http.Request>[];
      final client = ApiClient(
        baseUrl: 'http://gateway:7000/api',
        client: MockClient((request) async {
          requests.add(request);
          return http.Response('{}', 200);
        }),
      )..accessToken = 'jwt-test';
      addTearDown(client.close);
      final source = NotificationApiDataSource(client);
      const id = '11111111-1111-4111-8111-111111111111';
      await source.markAsRead('micro:$id');
      await source.markAsRead(id);
      await source.markAllAsRead('resident');
      expect(requests.map((request) => request.url.toString()), [
        'http://gateway:7000/api/notifications/$id/read',
        'http://gateway:7000/api/notifications/$id/read',
        'http://gateway:7000/api/notifications/read-all',
      ]);
      expect(
        requests.every(
          (request) =>
              request.method == 'PATCH' &&
              request.headers['authorization'] == 'Bearer jwt-test',
        ),
        isTrue,
      );
    },
  );

  test('đọc một inbox chứa cả lịch sử hóa đơn và thông báo bảo trì', () async {
    var reads = 0;
    final client = ApiClient(
      baseUrl: 'http://gateway:7000/api',
      client: MockClient((request) async {
        reads++;
        expect(request.url.toString(), 'http://gateway:7000/api/notifications');
        return http.Response(
          jsonEncode({
            'items': [
              {
                'id': 'invoice-notice',
                'userId': 'resident',
                'title': 'Hóa đơn đã nhập',
                'message': 'Lịch sử',
                'type': 'invoice',
                'createdAt': '2026-11-17T00:00:00Z',
                'isRead': true,
                'readAt': '2026-11-17T01:00:00Z',
              },
              {
                'id': 'maintenance-notice',
                'userId': 'resident',
                'title': 'Bảo trì',
                'message': 'Mới',
                'type': 'maintenance',
                'createdAt': '2026-11-18T00:00:00Z',
                'isRead': false,
                'readAt': null,
              },
            ],
            'unreadCount': 1,
          }),
          200,
          headers: {'content-type': 'application/json; charset=utf-8'},
        );
      }),
    );
    addTearDown(client.close);
    final items = await NotificationApiDataSource(client)
        .getForUser('resident');
    expect(reads, 1);
    expect(items.map((item) => item.id), [
      'invoice-notice',
      'maintenance-notice',
    ]);
    expect(items.first.isRead, isTrue);
    expect(items.last.type, AppNotificationType.maintenance);
  });
}
