import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:homie/app.dart';
import 'package:homie/dependencies.dart';

void main() {
  testWidgets('phiên hết hạn đóng trang riêng và quay về đăng nhập', (
    tester,
  ) async {
    final dependencies = AppDependencies.create(useMockData: true);
    await tester.runAsync(
      () => dependencies.authController.login(
        email: 'nam.management@homie.com',
        password: '12345678',
      ),
    );
    await tester.pumpWidget(HomieApp(dependencies: dependencies));
    await tester.pumpAndSettle();
    final navigator = tester.state<NavigatorState>(
      find.byType(Navigator).first,
    );
    navigator.push(
      MaterialPageRoute<void>(
        builder: (_) => const Scaffold(body: Text('Trang riêng đang mở')),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Trang riêng đang mở'), findsOneWidget);
    dependencies.apiClient.onSessionExpired!();
    await tester.pumpAndSettle();
    expect(dependencies.authController.currentUser, isNull);
    expect(dependencies.invoiceController.invoices, isEmpty);
    expect(find.text('Trang riêng đang mở'), findsNothing);
    expect(find.byKey(const ValueKey('auth-email')), findsOneWidget);
    expect(find.textContaining('Phiên đăng nhập đã hết hạn'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  test(
    'phản hồi hóa đơn phiên cũ không đi vào tài khoản đăng nhập lại',
    () async {
      final dependencies = AppDependencies.create(useMockData: true);
      addTearDown(dependencies.dispose);
      await dependencies.authController.login(
        email: 'nam.management@homie.com',
        password: '12345678',
      );
      final previous = dependencies.invoiceController;
      final pending = previous.load();
      dependencies.authController.logout();
      await dependencies.authController.login(
        email: 'anh.resident@homie.com',
        password: '12345678',
      );
      await expectLater(pending, completes);
      expect(dependencies.invoiceController.invoices, isEmpty);
      await dependencies.invoiceController.load();
      expect(dependencies.invoiceController.invoices, isNotEmpty);
    },
  );

  test('đăng xuất xóa dữ liệu và báo cáo của tài khoản cũ', () async {
    final dependencies = AppDependencies.create(useMockData: true);
    addTearDown(dependencies.dispose);
    await dependencies.authController.login(
      email: 'nam.management@homie.com',
      password: '12345678',
    );
    await dependencies.reportController.load();
    expect(dependencies.invoiceController.invoices, isNotEmpty);
    expect(dependencies.reportController.report, isNotNull);
    final invoices = dependencies.invoiceController;
    dependencies.authController.logout();
    expect(dependencies.invoiceController.invoices, isEmpty);
    expect(dependencies.apartmentMembershipController.residents, isEmpty);
    expect(dependencies.reportController.report, isNull);
    await dependencies.authController.login(
      email: 'anh.resident@homie.com',
      password: '12345678',
    );
    expect(identical(dependencies.invoiceController, invoices), isFalse);
    expect(dependencies.invoiceController.invoices, isEmpty);
    final current = dependencies.invoiceController;
    await dependencies.authController.updateProfile(
      fullName: 'Nguyễn Minh Anh',
      phoneNumber: '0901234567',
      dateOfBirth: null,
      contactAddress: 'Homie',
    );
    expect(identical(dependencies.invoiceController, current), isTrue);
  });

  testWidgets('cổng cư dân mở đăng nhập trước và cho phép tiếp tục như khách', (
    tester,
  ) async {
    await tester.pumpWidget(
      HomieApp(dependencies: AppDependencies.create(useMockData: true)),
    );
    await tester.pumpAndSettle();

    expect(find.text('Chào mừng trở lại'), findsOneWidget);
    expect(
      find.byKey(const ValueKey<String>('continue-as-guest')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey<String>('toggle-auth-mode')),
      findsOneWidget,
    );
    expect(find.text('Đăng ký'), findsOneWidget);
    expect(find.byKey(const ValueKey<String>('auth-email')), findsOneWidget);

    await tester.ensureVisible(
      find.byKey(const ValueKey<String>('continue-as-guest')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey<String>('continue-as-guest')));
    await tester.pumpAndSettle();

    expect(find.text('Khám phá không gian sống tại Homie'), findsOneWidget);
    expect(
      find.byKey(const ValueKey<String>('resident-login-button')),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey<String>('auth-email')), findsNothing);
  });

  testWidgets('cổng cư dân chuyển từ đăng nhập sang đăng ký và quay lại', (
    tester,
  ) async {
    await tester.pumpWidget(
      HomieApp(dependencies: AppDependencies.create(useMockData: true)),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey<String>('toggle-auth-mode')));
    await tester.pumpAndSettle();

    expect(find.text('Tạo tài khoản mới'), findsWidgets);
    expect(
      find.byKey(const ValueKey<String>('register-full-name')),
      findsOneWidget,
    );
    expect(find.text('Gửi mã xác minh email'), findsOneWidget);

    await tester.ensureVisible(
      find.byKey(const ValueKey<String>('toggle-auth-mode')),
    );
    await tester.tap(find.byKey(const ValueKey<String>('toggle-auth-mode')));
    await tester.pumpAndSettle();

    expect(find.text('Chào mừng trở lại'), findsOneWidget);
  });

  testWidgets('khách gửi yêu cầu liên hệ không cần tài khoản', (tester) async {
    await tester.pumpWidget(
      HomieApp(dependencies: AppDependencies.create(useMockData: true)),
    );
    await tester.pumpAndSettle();
    await tester.ensureVisible(
      find.byKey(const ValueKey<String>('continue-as-guest')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey<String>('continue-as-guest')));
    await tester.pumpAndSettle();

    final inquiryButton = find.text('Gửi yêu cầu').first;
    await tester.ensureVisible(inquiryButton);
    await tester.pumpAndSettle();
    await tester.tap(inquiryButton);
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const ValueKey<String>('guest-inquiry-full-name')),
      'Nguyễn Văn Khách',
    );
    await tester.enterText(
      find.byKey(const ValueKey<String>('guest-inquiry-phone')),
      '0901234567',
    );
    await tester.enterText(
      find.byKey(const ValueKey<String>('guest-inquiry-message')),
      'Tôi muốn xem căn hộ vào cuối tuần.',
    );
    await tester.tap(
      find.byKey(const ValueKey<String>('submit-guest-inquiry')),
    );
    await tester.pumpAndSettle();

    expect(find.textContaining('Ban quản lý sẽ liên hệ'), findsOneWidget);
  });

  testWidgets('tab nhân viên của Homie mở đăng nhập nội bộ', (tester) async {
    await tester.pumpWidget(
      HomieApp(dependencies: AppDependencies.create(useMockData: true)),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey<String>('portal-staff-tab')));
    await tester.pumpAndSettle();
    expect(find.text('Đăng nhập quản lý'), findsOneWidget);
    expect(find.byKey(const ValueKey<String>('auth-email')), findsOneWidget);
    expect(
      find.byKey(const ValueKey<String>('toggle-auth-mode')),
      findsNothing,
    );
    expect(
      find.byKey(const ValueKey<String>('continue-as-guest')),
      findsNothing,
    );
  });

  testWidgets('menu cư dân không tràn ở cửa sổ desktop thấp', (tester) async {
    tester.view.physicalSize = const Size(1365, 768);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      HomieApp(dependencies: AppDependencies.create(useMockData: true)),
    );
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const ValueKey<String>('auth-email')),
      'anh.resident@homie.com',
    );
    await tester.enterText(
      find.byKey(const ValueKey<String>('auth-password')),
      '12345678',
    );
    await tester.tap(find.text('Đăng nhập'));
    await tester.pumpAndSettle();

    expect(find.text('Hồ sơ cá nhân'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
