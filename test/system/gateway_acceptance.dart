// Run with npm run test:system:flutter in backend-microservices.
// This explicit test entry point uses a disposable backend, not the user's data.
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:homie/app.dart';
import 'package:homie/core/network/api_client.dart';
import 'package:homie/dependencies.dart';
import 'package:homie/features/amenities/screens/management/amenity_management_page.dart';
import 'package:homie/features/maintenance/screens/management/maintenance_management_page.dart';
import 'package:homie/features/resident_services/screens/management/service_management_page.dart';
import 'package:homie/features/security_incidents/screens/security_incident_page.dart';
import 'package:homie/features/staff_assignments/screens/staff_assignment_page.dart';
import 'package:homie/features/temporary_stays/screens/temporary_stay_page.dart';
import 'package:http/io_client.dart';

class _LiveHttp extends HttpOverrides {}

void main() {
  final fixturePath = Platform.environment['HOMIE_ACCEPTANCE_FIXTURE'];
  if (fixturePath == null) {
    throw StateError(
      'Use npm run test:system:flutter in backend-microservices.',
    );
  }
  final fixture =
      jsonDecode(File(fixturePath).readAsStringSync()) as Map<String, dynamic>;
  final people = fixture['people'] as Map<String, dynamic>;
  for (final role in people.keys) {
    testWidgets('Gateway thật: đăng nhập và chức năng $role', (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(1440, 1000);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      final storage = <String, String>{};
      const channel = MethodChannel(
        'plugins.it_nomads.com/flutter_secure_storage',
      );
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, (
        call,
      ) async {
        final arguments = Map<String, dynamic>.from(call.arguments as Map);
        final key = arguments['key'] as String?;
        switch (call.method) {
          case 'read':
            return storage[key];
          case 'write':
            storage[key!] = arguments['value'] as String;
          case 'delete':
            storage.remove(key);
        }
        return null;
      });
      addTearDown(
        () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
          channel,
          null,
        ),
      );
      final client = HttpOverrides.runWithHttpOverrides(
        () => ApiClient(
          baseUrl: fixture['baseUrl'] as String,
          client: IOClient(HttpClient()),
        ),
        _LiveHttp(),
      );
      final dependencies = AppDependencies.create(client: client);
      await tester.pumpWidget(HomieApp(dependencies: dependencies));
      await tester.pumpAndSettle();
      if (role != 'RESIDENT') {
        await tester.tap(
          find.byKey(const ValueKey<String>('portal-staff-tab')),
        );
        await tester.pumpAndSettle();
      }
      await tester.enterText(
        find.byKey(const ValueKey<String>('auth-email')),
        (people[role] as Map<String, dynamic>)['email'] as String,
      );
      await tester.enterText(
        find.byKey(const ValueKey<String>('auth-password')),
        fixture['password'] as String,
      );
      final submit = find.text('Đăng nhập').last;
      await tester.ensureVisible(submit);
      await tester.tap(submit);
      for (
        var attempt = 0;
        attempt < 200 && dependencies.authController.isLoading;
        attempt++
      ) {
        await tester.pump(const Duration(milliseconds: 25));
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 25)),
        );
      }
      await tester.pump();
      expect(
        dependencies.authController.currentUser?.email,
        (people[role] as Map<String, dynamic>)['email'],
      );
      for (var attempt = 0; attempt < 120; attempt++) {
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 25)),
        );
        await tester.pump(const Duration(milliseconds: 25));
        if (!dependencies.notificationController.isLoading &&
            !dependencies.reportController.isLoading &&
            !dependencies.residentDashboardController.isLoading) {
          break;
        }
      }
      await tester.pumpAndSettle();
      if (role == 'RESIDENT' &&
          find.text('Chọn căn hộ đang sử dụng').evaluate().isNotEmpty) {
        await tester.tap(find.textContaining('TEST-101').last);
        await tester.pumpAndSettle();
      }
      expect(tester.takeException(), isNull);
      expect(
        find.byKey(
          ValueKey<String>(
            '${role == 'RESIDENT' ? 'resident' : 'manager'}-dashboard-${(people[role] as Map<String, dynamic>)['id']}',
          ),
        ),
        findsOneWidget,
      );
      expect(dependencies.notificationController.errorMessage, isNull);
      if (role == 'ADMIN' || role == 'MANAGEMENT') {
        expect(dependencies.reportController.errorMessage, isNull);
      }
      if (role == 'RESIDENT') {
        expect(
          dependencies.apartmentMembershipController.apartments.any(
            (apartment) => apartment.id == fixture['apartmentId'],
          ),
          isTrue,
        );
        expect(
          dependencies.invoiceController.invoices.any(
            (invoice) => invoice.id == fixture['invoiceId'],
          ),
          isTrue,
        );
      }
      if (['RESIDENT', 'ACCOUNTANT', 'ADMIN', 'MANAGEMENT'].contains(role)) {
        final invoices = find
            .text(role == 'RESIDENT' ? 'Hóa đơn' : 'Hóa đơn & công nợ')
            .first;
        await tester.ensureVisible(invoices);
        await tester.tap(invoices);
        await tester.pump();
        for (var attempt = 0; attempt < 100; attempt++) {
          await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 25)),
          );
          await tester.pump(const Duration(milliseconds: 25));
          if (!dependencies.invoiceController.isLoading &&
              !dependencies.invoiceController.loadingFeeTypes &&
              !dependencies.apartmentMembershipController.isLoading) {
            break;
          }
        }
        await tester.pumpAndSettle();
        expect(
          find.text(
            role == 'RESIDENT' ? 'Hóa đơn căn hộ' : 'Hóa đơn và công nợ',
          ),
          findsOneWidget,
        );
        expect(dependencies.invoiceController.errorMessage, isNull);
        expect(
          dependencies.invoiceController.invoices.any(
            (invoice) => invoice.id == fixture['invoiceId'],
          ),
          isTrue,
        );
        expect(tester.takeException(), isNull);
        expect(
          find.byKey(const ValueKey('open-fee-catalog')),
          role == 'ADMIN' ? findsOneWidget : findsNothing,
        );
        if (role == 'ADMIN') {
          await tester.tap(find.byKey(const ValueKey('open-fee-catalog')));
          await tester.pump();
          await _settleRequests(
            tester,
            () => dependencies.invoiceController.loadingFeeCatalog,
          );
          expect(dependencies.invoiceController.feeCatalogError, isNull);
          expect(find.text('Danh mục phí'), findsOneWidget);
          await tester.tap(find.byKey(const ValueKey('fee-catalog-add')));
          await tester.pumpAndSettle();
          for (final entry in {
            'fee-code': 'UI_FEE',
            'fee-name': 'Phí kiểm thử giao diện',
            'fee-price': '25000',
          }.entries) {
            await tester.ensureVisible(find.byKey(ValueKey(entry.key)));
            await tester.enterText(
              find.byKey(ValueKey(entry.key)),
              entry.value,
            );
          }
          await tester.tap(find.byKey(const ValueKey('fee-save')));
          await tester.pump();
          await _settleRequests(
            tester,
            () => dependencies.invoiceController.savingFee,
          );
          expect(dependencies.invoiceController.feeCatalogError, isNull);
          final fee = dependencies.invoiceController.feeCatalog.singleWhere(
            (fee) => fee.code == 'UI_FEE',
          );
          expect(fee.defaultUnitPrice, 25000);
          final edit = find.byKey(ValueKey('fee-edit-${fee.id}'));
          await tester.ensureVisible(edit);
          await tester.tap(edit);
          await tester.pumpAndSettle();
          await tester.ensureVisible(find.byKey(const ValueKey('fee-price')));
          await tester.enterText(
            find.byKey(const ValueKey('fee-price')),
            '30000',
          );
          await tester.tap(find.byKey(const ValueKey('fee-save')));
          await tester.pump();
          await _settleRequests(
            tester,
            () => dependencies.invoiceController.savingFee,
          );
          expect(
            dependencies.invoiceController.feeCatalog
                .singleWhere((item) => item.id == fee.id)
                .defaultUnitPrice,
            30000,
          );
          final toggle = find.byKey(ValueKey('fee-active-${fee.id}'));
          await tester.ensureVisible(toggle);
          await tester.tap(toggle);
          await tester.pumpAndSettle();
          await tester.tap(find.widgetWithText(FilledButton, 'Ngừng áp dụng'));
          await tester.pump();
          await _settleRequests(
            tester,
            () => dependencies.invoiceController.savingFee,
          );
          expect(dependencies.invoiceController.feeCatalogError, isNull);
          expect(
            dependencies.invoiceController.feeCatalog
                .singleWhere((item) => item.id == fee.id)
                .isActive,
            isFalse,
          );
          expect(tester.takeException(), isNull);
        }
        if (role == 'ACCOUNTANT') {
          expect(
            dependencies.apartmentMembershipController.errorMessage,
            isNull,
          );
          expect(
            dependencies.apartmentMembershipController.memberships,
            isNotEmpty,
          );
          expect(
            dependencies.apartmentMembershipController.residents,
            isNotEmpty,
          );
          final before = dependencies.invoiceController.invoices
              .map((item) => item.id)
              .toSet();
          await tester.tap(find.text('Tạo hóa đơn').first);
          await tester.pump();
          await _settleRequests(
            tester,
            () => find.text('Tạo hóa đơn mới').evaluate().isEmpty,
          );
          await tester.ensureVisible(find.text('Thêm khoản phí'));
          await tester.tap(find.text('Thêm khoản phí'));
          await tester.pumpAndSettle();
          expect(
            find.byKey(const ValueKey('invoice-unit-price-0')),
            findsOneWidget,
          );
          await tester.ensureVisible(find.text('Tạo và phát hành'));
          await tester.tap(find.text('Tạo và phát hành'));
          await tester.pump();
          await _settleRequests(
            tester,
            () => dependencies.invoiceController.isLoading,
          );
          expect(dependencies.invoiceController.errorMessage, isNull);
          final created = dependencies.invoiceController.invoices
              .where((item) => !before.contains(item.id))
              .single;
          expect(created.totalAmount, 5000);
          expect(created.items, hasLength(1));
          expect(created.items.single.feeTypeCode, 'ACCEPTANCE_FEE');
          expect(created.isOutstanding, isTrue);
        }
      }

      Future<void> home() async {
        tester
            .state<NavigatorState>(find.byType(Navigator).first)
            .popUntil((route) => route.isFirst);
        await tester.pumpAndSettle();
      }

      Future<void> openFeature(
        String label,
        Type page,
        bool Function() pending,
        String? Function() error,
        bool Function() hasData,
      ) async {
        await home();
        final action = find.text(label).first;
        await tester.ensureVisible(action);
        await tester.tap(action);
        await tester.pump();
        await _settleRequests(
          tester,
          () =>
              pending() || dependencies.apartmentMembershipController.isLoading,
        );
        expect(find.byType(page), findsOneWidget);
        expect(error(), isNull, reason: '$role: $label');
        expect(
          hasData(),
          isTrue,
          reason: '$role: $label thiếu dữ liệu kiểm thử',
        );
        expect(tester.takeException(), isNull);
      }

      await home();
      if (role == 'RESIDENT') {
        await openFeature(
          'An ninh',
          SecurityIncidentPage,
          () => dependencies.securityIncidentController.isLoading,
          () => dependencies.securityIncidentController.errorMessage,
          () => true,
        );
        final before = dependencies.securityIncidentController.incidents
            .map((item) => item.id)
            .toSet();
        await tester.tap(find.text('Báo sự cố'));
        await tester.pumpAndSettle();
        for (final entry in {
          'security-incident-title': 'Tiếng ồn kiểm thử từ giao diện',
          'security-incident-description': 'Cư dân báo tiếng nhạc lớn ngoài hành lang trong kiểm thử độc lập.',
          'security-incident-location': 'Hành lang tầng 1',
        }.entries) {
          await tester.ensureVisible(find.byKey(ValueKey(entry.key)));
          await tester.enterText(find.byKey(ValueKey(entry.key)), entry.value);
        }
        await tester.tap(
          find.byKey(const ValueKey('security-incident-submit')),
        );
        await tester.pump();
        await _settleRequests(
          tester,
          () => dependencies.securityIncidentController.isLoading,
        );
        expect(dependencies.securityIncidentController.errorMessage, isNull);
        final created = dependencies.securityIncidentController.incidents
            .where((item) => !before.contains(item.id))
            .single;
        expect(created.apartmentId, fixture['apartmentId']);
        expect(
          created.reportedById,
          dependencies.authController.currentUser!.id,
        );
        expect(created.title, 'Tiếng ồn kiểm thử từ giao diện');
        expect(find.text(created.title), findsOneWidget);
        expect(tester.takeException(), isNull);
        await home();
      }
      if (role != 'ADMIN') {
        expect(find.text('Nhân sự & phân công'), findsNothing);
      }
      if (['RECEPTIONIST', 'SECURITY', 'TECHNICIAN'].contains(role)) {
        expect(find.text('Hóa đơn & công nợ'), findsNothing);
      }
      if (role == 'ADMIN') {
        await openFeature(
          'Nhân sự & phân công',
          StaffAssignmentPage,
          () => dependencies.staffAssignmentController.isLoading,
          () => dependencies.staffAssignmentController.errorMessage,
          () => dependencies.staffAssignmentController.staff.isNotEmpty,
        );
      }
      if ([
        'ADMIN',
        'MANAGEMENT',
        'RECEPTIONIST',
        'TECHNICIAN',
      ].contains(role)) {
        await openFeature(
          'Yêu cầu sửa chữa',
          MaintenanceManagementPage,
          () => dependencies.maintenanceController.isLoading,
          () => dependencies.maintenanceController.errorMessage,
          () => dependencies.maintenanceController.requests.isNotEmpty,
        );
        await openFeature(
          'Dịch vụ',
          ServiceManagementPage,
          () => dependencies.serviceController.isLoading,
          () => dependencies.serviceController.errorMessage,
          () => dependencies.serviceController.bookings.isNotEmpty,
        );
      }
      if (['ADMIN', 'MANAGEMENT', 'RECEPTIONIST', 'SECURITY'].contains(role)) {
        await openFeature(
          'Khách lưu trú',
          TemporaryStayPage,
          () => dependencies.temporaryStayController.isLoading,
          () => dependencies.temporaryStayController.errorMessage,
          () => dependencies.temporaryStayController.stays.isNotEmpty,
        );
      }
      if (['ADMIN', 'MANAGEMENT', 'SECURITY'].contains(role)) {
        await openFeature(
          'An ninh',
          SecurityIncidentPage,
          () => dependencies.securityIncidentController.isLoading,
          () => dependencies.securityIncidentController.errorMessage,
          () => dependencies.securityIncidentController.incidents.isNotEmpty,
        );
      }
      if (['ADMIN', 'MANAGEMENT', 'RECEPTIONIST'].contains(role)) {
        await openFeature(
          'Tiện ích',
          AmenityManagementPage,
          () => dependencies.amenityController.isLoading,
          () => dependencies.amenityController.errorMessage,
          () => dependencies.amenityController.bookings.isNotEmpty,
        );
        if (role == 'RECEPTIONIST') {
          expect(find.byTooltip('Khóa khung giờ'), findsNothing);
        }
      }
      // Unmount first so the app closes its controllers and real HTTP client.
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    });
  }
}

Future<void> _settleRequests(
  WidgetTester tester,
  bool Function() pending,
) async {
  for (var attempt = 0; attempt < 160; attempt++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 25)),
    );
    await tester.pump(const Duration(milliseconds: 25));
    if (!pending()) break;
  }
  expect(pending(), isFalse);
  await tester.pumpAndSettle();
}
