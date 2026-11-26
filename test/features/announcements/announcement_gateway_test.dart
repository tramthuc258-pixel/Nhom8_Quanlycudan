import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:homie/core/network/api_client.dart';
import 'package:homie/core/network/api_config.dart';
import 'package:homie/features/announcements/services/announcement_api_data_source.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  test('announcement Gateway preserves user-specific reads and publication commands', () async {
    var userId = 'resident-a';
    var read = true;
    final sent = <http.Request>[];
    final bulletin = <String, Object?>{
      'id': 'bulletin',
      'title': 'Fixture bulletin',
      'content': 'Fixture bulletin content',
      'category': 'general',
      'priority': 'important',
      'audience': 'residents',
      'publishedAt': '2026-11-18T03:00:00Z',
      'expiresAt': null,
      'isPinned': true,
      'isPublished': true,
      'authorName': 'Fixture manager',
      'buildingId': 'building-a',
      'buildingName': 'Tower A',
    };
    final client = ApiClient(
      baseUrl: ApiConfig.baseUrl,

      client: MockClient((request) async {
        sent.add(request);
        if (request.method == 'GET') {
          return http.Response(
            jsonEncode({
              'userId': userId,
              'items': [
                {...bulletin, 'isRead': read},
              ],
            }),
            200,
          );
        }
        if (request.method == 'DELETE') return http.Response('', 204);
        if (request.method == 'POST' ||
            request.url.path.endsWith('toggle-published')) {
          return http.Response(jsonEncode(bulletin), 200);
        }
        read = true;
        return http.Response(jsonEncode({'success': true, 'updated': 1}), 200);
      }),
    )..accessToken = 'shared-jwt';
    addTearDown(client.close);
    final source = AnnouncementApiDataSource(client);
    final items = await source.getAnnouncements();
    expect(items.single.buildingName, 'Tower A');
    expect(source.isRead('bulletin', 'resident-a'), isTrue);
    userId = 'resident-b';
    read = false;
    await source.getAnnouncements();
    expect(source.isRead('bulletin', 'resident-b'), isFalse);
    expect(source.isRead('bulletin', 'resident-a'), isTrue);
    await source.markAsRead('bulletin', 'resident-b');
    expect(source.isRead('bulletin', 'resident-b'), isTrue);
    await source.markAllAsRead('resident-b', ['bulletin', 'bulletin']);
    expect(jsonDecode(sent.last.body)['announcementIds'], ['bulletin']);
    await source.createAnnouncement(items.single);
    expect(jsonDecode(sent.last.body)['audience'], 'RESIDENTS');
    await source.togglePublished('bulletin');
    await source.deleteAnnouncement('bulletin');
    expect(source.isRead('bulletin', 'resident-a'), isFalse);
    expect(source.isRead('bulletin', 'resident-b'), isFalse);
    expect(
      sent.every(
        (request) =>
            request.url.toString().startsWith(
              '${ApiConfig.baseUrl}/announcements',
            ) &&
            request.headers['authorization'] == 'Bearer shared-jwt',
      ),
      isTrue,
    );
  });
}
