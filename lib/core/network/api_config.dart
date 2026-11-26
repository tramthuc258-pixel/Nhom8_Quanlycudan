import 'package:flutter/foundation.dart';

abstract final class ApiConfig {
  static const _configuredBaseUrl = String.fromEnvironment('API_BASE_URL');
  static const _configuredGatewayUrl = String.fromEnvironment(
    'GATEWAY_BASE_URL',
  );

  static String get gatewayBaseUrl {
    if (_configuredGatewayUrl.isNotEmpty) {
      return _withoutTrailingSlash(_configuredGatewayUrl);
    }
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      return 'http://10.0.2.2:7000/api';
    }
    return 'http://localhost:7000/api';
  }

  static String get baseUrl {
    if (_configuredBaseUrl.isNotEmpty) {
      return _withoutTrailingSlash(_configuredBaseUrl);
    }

    return gatewayBaseUrl;
  }

  static String _withoutTrailingSlash(String value) =>
      value.endsWith('/') ? value.substring(0, value.length - 1) : value;
}
