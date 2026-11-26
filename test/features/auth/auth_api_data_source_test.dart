import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:homie/core/enums/user_role.dart';
import 'package:homie/core/network/api_client.dart';
import 'package:homie/core/network/api_exception.dart';
import 'package:homie/features/auth/models/authentication_exception.dart';
import 'package:homie/features/auth/services/auth_api_data_source.dart';
import 'package:homie/features/auth/services/auth_session_store.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  test('refresh bị thu hồi xóa token và báo hết phiên', () async {
    final store = _MemorySessions()
      ..access = 'old-access'
      ..refresh = 'old-refresh';
    var expired = 0;
    final api =
        ApiClient(
            baseUrl: 'http://localhost:7000/api',
            client: MockClient((_) async => http.Response('{}', 401)),
          )
          ..accessToken = 'old-access'
          ..onSessionExpired = () => expired++;
    addTearDown(api.close);
    AuthApiDataSource(api, sessionStore: store);
    await expectLater(api.get('/apartments'), throwsA(isA<ApiException>()));
    expect(store.access, isNull);
    expect(store.refresh, isNull);
    expect(api.accessToken, isNull);
    expect(expired, 1);
  });

  test('lỗi máy chủ khi gia hạn giữ phiên để thử lại', () async {
    final store = _MemorySessions()
      ..access = 'old-access'
      ..refresh = 'old-refresh';
    final api = ApiClient(
      baseUrl: 'http://localhost:7000/api',
      client: MockClient(
        (request) async => http.Response(
          '{}',
          request.url.path.endsWith('/auth/refresh') ? 503 : 401,
        ),
      ),
    )..accessToken = 'old-access';
    addTearDown(api.close);
    AuthApiDataSource(api, sessionStore: store);
    await expectLater(api.get('/apartments'), throwsA(isA<ApiException>()));
    expect(store.refresh, 'old-refresh');
    expect(store.access, 'old-access');
  });

  test('mất mạng khi khôi phục không xóa phiên đã lưu', () async {
    final store = _MemorySessions()
      ..access = 'old-access'
      ..refresh = 'old-refresh';
    final api = ApiClient(
      baseUrl: 'http://localhost:7000/api',
      client: MockClient((_) async => http.Response('{}', 503)),
    );
    addTearDown(api.close);
    final data = AuthApiDataSource(api, sessionStore: store);
    expect(await data.restoreSession(), isNull);
    expect(store.refresh, 'old-refresh');
    expect(store.access, 'old-access');
  });

  Map<String, Object?> session(String name) => <String, Object?>{
    'accessToken': '$name-access',
    'refreshToken': '$name-refresh',
    'user': <String, Object?>{
      'id': name,
      'fullName': name,
      'email': '$name@example.test',
      'roles': <String>['RESIDENT'],
    },
  };

  test('đăng xuất phản hồi chậm không xóa phiên đăng nhập mới', () async {
    final logoutStarted = Completer<void>();
    final logoutResponse = Completer<http.Response>();
    final store = _MemorySessions()
      ..access = 'old-access'
      ..refresh = 'old-refresh';
    final api = ApiClient(
      baseUrl: 'http://localhost:7000/api',
      client: MockClient((request) async {
        if (request.url.path.endsWith('/auth/logout')) {
          logoutStarted.complete();
          return logoutResponse.future;
        }
        return http.Response(jsonEncode(session('new')), 200);
      }),
    )..accessToken = 'old-access';
    addTearDown(api.close);
    final dataSource = AuthApiDataSource(api, sessionStore: store);
    dataSource.logout();
    await logoutStarted.future;
    await dataSource.login(email: 'new@example.test', password: 'password-123');
    logoutResponse.complete(http.Response('', 204));
    await Future<void>.delayed(Duration.zero);
    expect(api.accessToken, 'new-access');
    expect(store.access, 'new-access');
    expect(store.refresh, 'new-refresh');
  });

  test('refresh đang chờ không khôi phục phiên sau khi đăng xuất', () async {
    final refreshStarted = Completer<void>();
    final refreshResponse = Completer<http.Response>();
    final store = _MemorySessions()
      ..access = 'old-access'
      ..refresh = 'old-refresh';
    final api = ApiClient(
      baseUrl: 'http://localhost:7000/api',
      client: MockClient((request) async {
        if (request.url.path.endsWith('/auth/refresh')) {
          refreshStarted.complete();
          return refreshResponse.future;
        }
        if (request.url.path.endsWith('/auth/logout')) {
          return http.Response('', 204);
        }
        return request.headers['authorization'] == 'Bearer refreshed-access'
            ? http.Response('{"items":[]}', 200)
            : http.Response('{"message":"Expired"}', 401);
      }),
    )..accessToken = 'old-access';
    addTearDown(api.close);
    final dataSource = AuthApiDataSource(api, sessionStore: store);
    final request = api.get('/apartments');
    final rejected = expectLater(request, throwsA(anything));
    await refreshStarted.future;
    dataSource.logout();
    await Future<void>.delayed(Duration.zero);
    refreshResponse.complete(
      http.Response(jsonEncode(session('refreshed')), 200),
    );
    await rejected;
    expect(api.accessToken, isNull);
    expect(store.access, isNull);
    expect(store.refresh, isNull);
  });
  test('đăng ký gọi gửi OTP trước rồi mới xác minh tạo tài khoản', () async {
    final requests = <http.Request>[];
    final httpClient = MockClient((request) async {
      requests.add(request);
      if (request.url.path.endsWith('/auth/register')) {
        return http.Response(
          jsonEncode(<String, Object?>{
            'message': 'Mã OTP đã được gửi.',
            'expiresInSeconds': 900,
            'developmentCode': '123456',
          }),
          201,
          headers: <String, String>{'content-type': 'application/json'},
        );
      }
      return http.Response(
        jsonEncode(<String, Object?>{
          'accessToken': 'jwt-resident-token',
          'user': <String, Object?>{
            'id': 'resident-new',
            'fullName': 'Lê Thanh Bình',
            'email': 'binh@example.com',
            'phone': null,
            'dateOfBirth': null,
            'contactAddress': null,
            'apartmentCode': null,
            'roles': <String>['RESIDENT'],
          },
        }),
        200,
        headers: <String, String>{'content-type': 'application/json'},
      );
    });
    final apiClient = ApiClient(
      baseUrl: 'http://localhost:3000/api',
      client: httpClient,
    );
    addTearDown(apiClient.close);
    final dataSource = AuthApiDataSource(apiClient);

    final otp = await dataSource.requestRegistrationOtp(
      fullName: 'Lê Thanh Bình',
      email: 'binh@example.com',
      password: '12345678',
    );
    expect(otp.developmentCode, '123456');
    expect(apiClient.accessToken, isNull);

    final user = await dataSource.verifyRegistrationOtp(
      email: 'binh@example.com',
      code: '123456',
    );
    expect(user.email, 'binh@example.com');
    expect(user.apartmentCode, isNull);
    expect(apiClient.accessToken, 'jwt-resident-token');
    expect(requests.map((item) => item.url.path), <String>[
      '/api/auth/register',
      '/api/auth/register/verify',
    ]);
  });

  test('đăng nhập qua API lưu JWT và chuyển dữ liệu người dùng', () async {
    late http.Request receivedRequest;
    final httpClient = MockClient((request) async {
      receivedRequest = request;
      return http.Response(
        jsonEncode(<String, Object?>{
          'accessToken': 'jwt-test-token',
          'user': <String, Object?>{
            'id': 'user-1',
            'fullName': 'Quản trị viên',
            'email': 'admin@example.com',
            'phone': '0900000000',
            'dateOfBirth': null,
            'contactAddress': null,
            'apartmentCode': null,
            'roles': <String>['ADMIN'],
          },
        }),
        200,
        headers: <String, String>{'content-type': 'application/json'},
      );
    });
    final apiClient = ApiClient(
      baseUrl: 'http://localhost:3000/api',
      client: httpClient,
    );
    addTearDown(apiClient.close);
    final dataSource = AuthApiDataSource(apiClient);

    final user = await dataSource.login(
      email: 'admin@example.com',
      password: 'password-123',
    );

    expect(receivedRequest.method, 'POST');
    expect(receivedRequest.url.path, '/api/auth/login');
    expect(apiClient.accessToken, 'jwt-test-token');
    expect(user.email, 'admin@example.com');
    expect(user.role, UserRole.admin);
  });

  test('lỗi từ API được hiển thị thành lỗi đăng nhập tiếng Việt', () async {
    final httpClient = MockClient(
      (_) async => http.Response(
        jsonEncode(<String, Object?>{
          'message': 'Email hoặc mật khẩu không đúng.',
        }),
        401,
        headers: <String, String>{'content-type': 'application/json'},
      ),
    );
    final apiClient = ApiClient(
      baseUrl: 'http://localhost:3000/api',
      client: httpClient,
    );
    addTearDown(apiClient.close);
    final dataSource = AuthApiDataSource(apiClient);

    expect(
      () =>
          dataSource.login(email: 'sai@example.com', password: 'password-123'),
      throwsA(
        isA<AuthenticationException>().having(
          (error) => error.message,
          'message',
          'Email hoặc mật khẩu không đúng.',
        ),
      ),
    );
  });
}

class _MemorySessions extends AuthSessionStore {
  String? access;
  String? refresh;
  @override
  Future<String?> readAccessToken() async => access;
  @override
  Future<String?> readRefreshToken() async => refresh;
  @override
  Future<void> saveAccessToken(String token) async => access = token;
  @override
  Future<void> saveSession({
    required String accessToken,
    required String refreshToken,
  }) async {
    access = accessToken;
    refresh = refreshToken;
  }

  @override
  Future<void> clear() async {
    access = null;
    refresh = null;
  }
}
