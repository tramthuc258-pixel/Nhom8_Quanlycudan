import 'package:homie/core/network/api_client.dart';

import '../models/audit_log_entry.dart';

class AuditLogApiDataSource {
  const AuditLogApiDataSource(this._client);

  final ApiClient _client;

  Future<List<AuditLogEntry>> findAll({
    String? action,
    String? resource,
    String? actorId,
    DateTime? from,
    DateTime? to,
    int limit = 150,
  }) async {
    if (limit < 1 || limit > 200) {
      throw RangeError.range(limit, 1, 200, 'limit');
    }
    final query = Uri(
      queryParameters: <String, String>{
        if (action != null && action.isNotEmpty) 'action': action,
        if (resource != null && resource.isNotEmpty) 'resource': resource,
        if (actorId != null && actorId.isNotEmpty) 'actorId': actorId,
        if (from != null) 'from': from.toUtc().toIso8601String(),
        if (to != null) 'to': to.toUtc().toIso8601String(),
        'limit': '$limit',
      },
    ).query;
    final response = await _client.get('/audit-logs?$query');
    return (response['items'] as List<dynamic>? ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(AuditLogEntry.fromMap)
        .toList(growable: false);
  }
}
