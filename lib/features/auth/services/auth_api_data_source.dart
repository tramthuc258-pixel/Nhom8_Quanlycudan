import 'dart:async';

import 'package:homie/core/network/api_client.dart';
import 'package:homie/core/network/api_exception.dart';
import 'package:homie/features/auth/models/authentication_exception.dart';
import 'package:homie/features/auth/models/user_model.dart';
import 'package:homie/features/auth/models/forgot_password_result.dart';
import 'package:homie/features/auth/models/registration_otp_result.dart';

import 'auth_data_source.dart';
import 'auth_session_store.dart';

class AuthApiDataSource implements AuthDataSource {
  AuthApiDataSource(this._apiClient, {this.sessionStore}) {
    if (sessionStore != null) {
      _apiClient.refreshAccessToken = _refreshAccessToken;
    }
  }

  final ApiClient _apiClient;
  final AuthSessionStore? sessionStore;
  int _generation = 0;
  Future<void> _storageTail = Future<void>.value();

  Future<T> _storage<T>(Future<T> Function() operation) {
    final result = _storageTail.then((_) => operation());
    _storageTail = result.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {},
    );
    return result;
  }

  bool _current(int generation) => generation == _generation;

  Future<void> _clearStorage(int generation) => _storage(() async {
    if (_current(generation)) await sessionStore?.clear();
  });

  @override
  Future<UserModel?> restoreSession() async {
    final generation = _generation;
    final store = sessionStore;
    if (store == null) return null;
    try {
      final token = await store.readAccessToken();
      final refreshToken = await store.readRefreshToken();
      if (!_current(generation)) return null;
      if ((token == null || token.isEmpty) &&
          (refreshToken == null || refreshToken.isEmpty)) {
        return null;
      }
      _apiClient.accessToken = token;
      if ((token == null || token.isEmpty) && !await _refreshAccessToken()) {
        return null;
      }
      final response = await _apiClient.get('/auth/profile');
      if (!_current(generation)) return null;
      return UserModel.fromApiMap(response);
    } catch (error) {
      if (error is ApiException &&
          (error.statusCode == 401 || error.statusCode == 403)) {
        await _expireSession(generation);
      }
      return null;
    }
  }

  @override
  Future<UserModel> login({
    required String email,
    required String password,
  }) async {
    return _authenticate('/auth/login', <String, Object?>{
      'email': email,
      'password': password,
    });
  }

  @override
  Future<RegistrationOtpResult> requestRegistrationOtp({
    required String fullName,
    required String email,
    required String password,
  }) async {
    try {
      final response = await _apiClient.post(
        '/auth/register',
        body: <String, Object?>{
          'fullName': fullName,
          'email': email,
          'password': password,
        },
      );
      return RegistrationOtpResult(
        message:
            response['message'] as String? ??
            'Homie đã gửi mã OTP xác minh đến email của bạn.',
        expiresInSeconds: response['expiresInSeconds'] as int? ?? 900,
        developmentCode: response['developmentCode'] as String?,
      );
    } on ApiException catch (error) {
      throw AuthenticationException(error.message);
    }
  }

  @override
  Future<UserModel> verifyRegistrationOtp({
    required String email,
    required String code,
  }) {
    return _authenticate('/auth/register/verify', <String, Object?>{
      'email': email,
      'code': code,
    });
  }

  @override
  Future<ForgotPasswordResult> requestPasswordReset({
    required String email,
  }) async {
    try {
      final response = await _apiClient.post(
        '/auth/forgot-password',
        body: <String, Object?>{'email': email},
      );
      return ForgotPasswordResult(
        message:
            response['message'] as String? ??
            'Nếu email tồn tại, Homie đã gửi mã đặt lại mật khẩu.',
        developmentCode: response['developmentCode'] as String?,
      );
    } on ApiException catch (error) {
      throw AuthenticationException(error.message);
    }
  }

  @override
  Future<void> resetPassword({
    required String email,
    required String code,
    required String newPassword,
  }) async {
    try {
      await _apiClient.post(
        '/auth/reset-password',
        body: <String, Object?>{
          'email': email,
          'code': code,
          'newPassword': newPassword,
        },
      );
    } on ApiException catch (error) {
      throw AuthenticationException(error.message);
    }
  }

  Future<UserModel> _authenticate(
    String path,
    Map<String, Object?> body,
  ) async {
    final generation = ++_generation;
    _apiClient.invalidateSession();
    try {
      await _clearStorage(generation);
      final response = await _apiClient.post(
        path,
        body: body,
        retryOnUnauthorized: false,
      );
      if (!_current(generation)) {
        throw const AuthenticationException('Phiên đăng nhập đã thay đổi.');
      }
      final token = response['accessToken'];
      final refreshToken = response['refreshToken'];
      final user = response['user'];
      if (token is! String || user is! Map<String, dynamic>) {
        throw const AuthenticationException('Phản hồi đăng nhập không hợp lệ.');
      }
      _apiClient.accessToken = token;
      if (refreshToken is String && refreshToken.isNotEmpty) {
        await _storage(() async {
          if (_current(generation)) {
            await sessionStore?.saveSession(
              accessToken: token,
              refreshToken: refreshToken,
            );
          }
        });
      } else {
        await _storage(() async {
          if (_current(generation)) await sessionStore?.saveAccessToken(token);
        });
      }
      if (!_current(generation)) {
        throw const AuthenticationException('Phiên đăng nhập đã thay đổi.');
      }
      return UserModel.fromApiMap(user);
    } on ApiException catch (error) {
      throw AuthenticationException(error.message);
    }
  }

  @override
  Future<UserModel> updateProfile({
    required String userId,
    required String fullName,
    required String phoneNumber,
    required DateTime? dateOfBirth,
    required String contactAddress,
    String? avatarUrl,
  }) async {
    try {
      final response = await _apiClient.patch(
        '/auth/profile',
        body: <String, Object?>{
          'fullName': fullName,
          if (phoneNumber.trim().isNotEmpty) 'phoneNumber': phoneNumber,
          'dateOfBirth': dateOfBirth?.toIso8601String(),
          if (contactAddress.trim().isNotEmpty)
            'contactAddress': contactAddress,
          'avatarUrl': ?avatarUrl,
        },
      );
      return UserModel.fromApiMap(response);
    } on ApiException catch (error) {
      throw AuthenticationException(error.message);
    }
  }

  @override
  Future<void> changePassword({
    required String userId,
    required String currentPassword,
    required String newPassword,
  }) async {
    final generation = _generation;
    try {
      final response = await _apiClient.post(
        '/auth/change-password',
        body: <String, Object?>{
          'currentPassword': currentPassword,
          'newPassword': newPassword,
        },
      );
      if (!await _saveTokens(response, generation)) {
        throw const AuthenticationException(
          'Phản hồi đổi mật khẩu không hợp lệ.',
        );
      }
    } on ApiException catch (error) {
      throw AuthenticationException(error.message);
    }
  }

  @override
  void logout() {
    _generation++;
    _apiClient.invalidateSession();
    unawaited(_revokeAndClear());
  }

  Future<bool> _refreshAccessToken() async {
    final generation = _generation;
    final store = sessionStore;
    if (store == null) return false;
    final token = await _storage(store.readRefreshToken);
    if (!_current(generation)) return false;
    if (token == null || token.isEmpty) {
      await _expireSession(generation);
      return false;
    }
    try {
      final response = await _apiClient.post(
        '/auth/refresh',
        body: <String, Object?>{'refreshToken': token},
        retryOnUnauthorized: false,
      );
      if (await _saveTokens(response, generation)) return true;
      if (!_current(generation)) return false;
      throw const ApiException(
        'Máy chủ trả về phiên không hợp lệ.',
        statusCode: 502,
      );
    } on ApiException catch (error) {
      if (error.statusCode == 401 || error.statusCode == 403) {
        await _expireSession(generation);
        return false;
      }
      rethrow;
    }
  }

  Future<void> _expireSession(int generation) async {
    if (!_current(generation)) return;
    _apiClient.invalidateSession();
    await _clearStorage(generation);
    if (_current(generation)) _apiClient.onSessionExpired?.call();
  }

  Future<bool> _saveTokens(
    Map<String, dynamic> response,
    int generation,
  ) async {
    if (!_current(generation)) return false;
    final accessToken = response['accessToken'];
    final refreshToken = response['refreshToken'];
    if (accessToken is! String || refreshToken is! String) return false;
    _apiClient.accessToken = accessToken;
    await _storage(() async {
      if (_current(generation)) {
        await sessionStore?.saveSession(
          accessToken: accessToken,
          refreshToken: refreshToken,
        );
      }
    });
    return _current(generation);
  }

  Future<void> _revokeAndClear() async {
    final store = sessionStore;
    String? refreshToken;
    try {
      refreshToken = await _storage(() async {
        final previous = await store?.readRefreshToken();
        await store?.clear();
        return previous;
      });
    } catch (_) {
      return;
    }
    if (refreshToken != null && refreshToken.isNotEmpty) {
      try {
        await _apiClient.post(
          '/auth/logout',
          body: <String, Object?>{'refreshToken': refreshToken},
          retryOnUnauthorized: false,
        );
      } catch (_) {
        // Phiên cục bộ vẫn phải được xóa nếu máy chủ tạm thời không truy cập được.
      }
    }
  }
}
