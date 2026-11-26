import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:homie/core/enums/user_role.dart';
import 'package:homie/core/routes/app_router.dart';
import 'package:homie/dependencies.dart';
import 'package:homie/features/auth/models/user.dart';
import 'package:homie/features/invoices/screens/resident/invoice_detail_page.dart';

void main() {
  testWidgets('push đang mở bị dừng khi người dùng đăng xuất', (tester) async {
    final dependencies = AppDependencies.create(useMockData: true);
    addTearDown(dependencies.dispose);
    final user = await tester.runAsync(
      () => dependencies.authController.login(
        email: 'anh.resident@homie.com',
        password: '12345678',
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () => AppRouter.openPushReference(
              context: context,
              dependencies: dependencies,
              user: user!,
              notificationId: 'push-test',
              referenceType: 'invoice',
              referenceId: 'invoice-001',
            ),
            child: const Text('Mở hóa đơn từ push'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Mở hóa đơn từ push'));
    dependencies.authController.logout();
    await tester.pump();
    await tester.pump(const Duration(seconds: 2));
    await tester.pumpAndSettle();
    expect(find.byType(InvoiceDetailPage), findsNothing);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
    'a technician opens the referenced maintenance detail from push',
    (tester) async {
      tester.view.physicalSize = const Size(430, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final dependencies = AppDependencies.create(useMockData: true);
      addTearDown(dependencies.dispose);
      const user = User(
        id: 'technician-001',
        fullName: 'Kỹ thuật viên',
        email: 'tech@example.test',
        role: UserRole.technician,
      );
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () => AppRouter.openPushReference(
                  context: context,
                  dependencies: dependencies,
                  user: user,
                  notificationId: 'micro:push-test',
                  referenceType: 'maintenance_request',
                  referenceId: 'maintenance-005',
                ),
                child: const Text('Mở từ push'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Mở từ push'));
      await tester.pump();
      await tester.pump(const Duration(seconds: 2));
      await tester.pumpAndSettle();
      final details = find.byType(BottomSheet);
      expect(details, findsOneWidget);
      expect(
        find.descendant(of: details, matching: find.text('YC-2026-1005')),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: details,
          matching: find.text('Kiểm tra chuông cửa căn hộ'),
        ),
        findsOneWidget,
      );
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
}
