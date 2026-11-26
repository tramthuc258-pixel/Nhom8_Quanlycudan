import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:homie/core/notifications/push_notification_service.dart';
import 'package:homie/features/auth/models/authentication_exception.dart';
import 'package:homie/features/auth/models/forgot_password_result.dart';
import 'package:homie/features/auth/models/registration_otp_result.dart';
import 'package:homie/features/auth/models/user.dart';
import 'package:homie/features/auth/services/auth_repository.dart';
import 'package:homie/features/auth/services/login.dart';
import 'package:homie/features/auth/services/register.dart';

class AuthController extends ChangeNotifier {
  AuthController(
    this._login,
    this._register, [
    this._repository,
    this._pushNotificationService,
  ]);
  final Login _login;
  final Register _register;
  final AuthRepository? _repository;
  final PushNotificationService? _pushNotificationService;
  bool _isLoading = false;
  bool _disposed = false;
  int _sessionGeneration = 0;
  String? _errorMessage;
  User? _currentUser;

  bool get isLoading => _isLoading;
  String? get errorMessage => _errorMessage;
  User? get currentUser => _currentUser;
  bool get isAuthenticated => _currentUser != null;
  bool _current(int generation) =>
      !_disposed && generation == _sessionGeneration;

  Future<T?> _run<T>(
    Future<T> Function() operation, {
    required String failureMessage,
    void Function(T)? onSuccess,
  }) async {
    if (_isLoading || _disposed) return null;
    final generation = _sessionGeneration;
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();
    try {
      final result = await operation();
      if (!_current(generation)) return null;
      onSuccess?.call(result);
      return result;
    } on AuthenticationException catch (error) {
      if (_current(generation)) _errorMessage = error.message;
      return null;
    } catch (_) {
      if (_current(generation)) _errorMessage = failureMessage;
      return null;
    } finally {
      if (_current(generation)) {
        _isLoading = false;
        notifyListeners();
      }
    }
  }

  void _acceptUser(User user) {
    _currentUser = user;
    unawaited(_pushNotificationService?.registerCurrentDevice());
  }

  Future<void> restoreSession() async {
    final repository = _repository;
    if (repository == null || _currentUser != null) return;
    await _run<User?>(
      repository.restoreSession,
      failureMessage: 'Không thể khôi phục phiên đăng nhập lúc này.',
      onSuccess: (user) {
        if (user != null) _acceptUser(user);
      },
    );
  }

  Future<User?> login({required String email, required String password}) =>
      _run<User>(
        () => _login(email: email, password: password),
        failureMessage: 'Không thể đăng nhập lúc này. Vui lòng thử lại.',
        onSuccess: _acceptUser,
      );

  Future<RegistrationOtpResult?> requestRegistrationOtp({
    required String fullName,
    required String email,
    required String password,
  }) => _run<RegistrationOtpResult>(
    () => _register.requestOtp(
      fullName: fullName,
      email: email,
      password: password,
    ),
    failureMessage: 'Không thể tạo tài khoản lúc này. Vui lòng thử lại.',
  );

  Future<User?> verifyRegistrationOtp({
    required String email,
    required String code,
  }) => _run<User>(
    () => _register.verifyOtp(email: email, code: code),
    failureMessage: 'Không thể xác minh đăng ký lúc này.',
    onSuccess: _acceptUser,
  );

  Future<ForgotPasswordResult?> requestPasswordReset({
    required String email,
  }) async {
    final repository = _repository;
    if (repository == null) return null;
    return _run<ForgotPasswordResult>(
      () => repository.requestPasswordReset(email: email),
      failureMessage: 'Không thể gửi mã xác nhận lúc này.',
    );
  }

  Future<bool> resetPassword({
    required String email,
    required String code,
    required String newPassword,
  }) async {
    final repository = _repository;
    if (repository == null) return false;
    return await _run<bool>(() async {
          await repository.resetPassword(
            email: email,
            code: code,
            newPassword: newPassword,
          );
          return true;
        }, failureMessage: 'Không thể đặt lại mật khẩu lúc này.') ??
        false;
  }

  void clearError() {
    if (_disposed || _errorMessage == null) return;
    _errorMessage = null;
    notifyListeners();
  }

  void _clearSession(String? message) {
    if (_disposed) return;
    _sessionGeneration++;
    _isLoading = false;
    unawaited(_pushNotificationService?.deactivateCurrentDevice());
    _repository?.logout();
    _currentUser = null;
    _errorMessage = message;
    notifyListeners();
  }

  void rejectCurrentLogin(String message) => _clearSession(message);
  void logout() => _clearSession(null);

  Future<bool> updateProfile({
    required String fullName,
    required String phoneNumber,
    required DateTime? dateOfBirth,
    required String contactAddress,
    String? avatarUrl,
  }) async {
    final user = _currentUser;
    final repository = _repository;
    if (user == null || repository == null || _isLoading || _disposed) {
      return false;
    }
    if (fullName.trim().length < 2) {
      _errorMessage = 'Họ và tên phải có ít nhất 2 ký tự.';
      notifyListeners();
      return false;
    }
    final updated = await _run<User>(
      () => repository.updateProfile(
        userId: user.id,
        fullName: fullName,
        phoneNumber: phoneNumber,
        dateOfBirth: dateOfBirth,
        contactAddress: contactAddress,
        avatarUrl: avatarUrl,
      ),
      failureMessage: 'Không thể cập nhật hồ sơ lúc này.',
      onSuccess: (user) => _currentUser = user,
    );
    return updated != null;
  }

  Future<bool> updateAvatar(String avatarUrl) {
    final user = _currentUser;
    if (user == null) return Future<bool>.value(false);
    return updateProfile(
      fullName: user.fullName,
      phoneNumber: user.phoneNumber ?? '',
      dateOfBirth: user.dateOfBirth,
      contactAddress: user.contactAddress ?? '',
      avatarUrl: avatarUrl,
    );
  }

  Future<bool> changePassword({
    required String currentPassword,
    required String newPassword,
  }) async {
    final user = _currentUser;
    final repository = _repository;
    if (user == null || repository == null || _isLoading || _disposed) {
      return false;
    }
    if (newPassword.length < 8) {
      _errorMessage = 'Mật khẩu mới phải có ít nhất 8 ký tự.';
      notifyListeners();
      return false;
    }
    final changed = await _run<User>(
      () async {
        await repository.changePassword(
          userId: user.id,
          currentPassword: currentPassword,
          newPassword: newPassword,
        );
        return user.copyWith(mustChangePassword: false);
      },
      failureMessage: 'Không thể đổi mật khẩu lúc này.',
      onSuccess: (user) => _currentUser = user,
    );
    return changed != null;
  }

  @override
  void dispose() {
    _disposed = true;
    _sessionGeneration++;
    super.dispose();
  }
}
