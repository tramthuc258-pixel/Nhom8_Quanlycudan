import 'package:homie/core/network/api_client.dart';
import 'package:homie/core/network/api_exception.dart';
import 'package:homie/features/notifications/models/app_notification.dart';
import 'package:homie/features/notifications/services/notification_data_source.dart';

class NotificationApiDataSource implements NotificationDataSource {
  const NotificationApiDataSource(
    this._apiClient, {
    this.pathPrefix = '/notifications',
  });

  final ApiClient _apiClient;
  final String pathPrefix;

  @override
  Future<List<AppNotification>> getForUser(String userId) async {
    try {
      final response = await _apiClient.get(pathPrefix);
      final items = response['items'];
      if (items is! List) {
        throw StateError('Dữ liệu thông báo không hợp lệ.');
      }
      return items
          .whereType<Map>()
          .map(
            (item) => AppNotification.fromMap(Map<String, Object?>.from(item)),
          )
          .toList(growable: false);
    } on ApiException catch (error) {
      throw StateError(error.message);
    }
  }

  @override
  Future<void> markAsRead(String notificationId) async {
    try {
      // Pushes delivered before inbox consolidation carry the old client prefix.
      final id = notificationId.startsWith('micro:')
          ? notificationId.substring('micro:'.length)
          : notificationId;
      await _apiClient.patch('$pathPrefix/$id/read');
    } on ApiException catch (error) {
      throw StateError(error.message);
    }
  }

  @override
  Future<void> markAllAsRead(String userId) async {
    try {
      await _apiClient.patch('$pathPrefix/read-all');
    } on ApiException catch (error) {
      throw StateError(error.message);
    }
  }
}
