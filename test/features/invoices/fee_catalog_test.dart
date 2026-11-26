import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:homie/core/enums/user_role.dart';
import 'package:homie/features/apartments/models/apartment.dart';
import 'package:homie/features/apartments/models/apartment_status.dart';
import 'package:homie/features/invoices/controllers/invoice_controller.dart';
import 'package:homie/features/invoices/models/fee_type.dart';
import 'package:homie/features/invoices/models/unbilled_service_charge.dart';
import 'package:homie/features/invoices/screens/management/fee_catalog_page.dart';
import 'package:homie/features/invoices/services/invoice_mock_data_source.dart';
import 'package:homie/features/invoices/services/invoice_repository_impl.dart';
import 'package:homie/features/invoices/widgets/management/invoice_editor_dialog.dart';
import 'package:homie/features/residents/models/apartment_membership.dart';
import 'package:homie/features/residents/models/membership_status.dart';
import 'package:homie/features/residents/models/membership_type.dart';
import 'package:homie/features/residents/models/resident.dart';

void main() {
  test('danh mục mẫu dùng ba khoản phí định kỳ đã thống nhất', () async {
    final fees = await InvoiceMockDataSource().getFeeTypes();
    expect(
      fees.map((fee) => fee.code),
      unorderedEquals(['MANAGEMENT_FEE', 'WATER_FEE', 'PARKING_FEE']),
    );
    expect(fees.every((fee) => fee.isActive), isTrue);
  });

  test('chỉ Admin quản lý danh mục phí trong bảy vai trò', () {
    expect(UserRole.values.where((role) => role.canManageFeeCatalog), [
      UserRole.admin,
    ]);
    expect(UserRole.values.where((role) => role.canManageInvoices), [
      UserRole.admin,
      UserRole.accountant,
    ]);
  });

  testWidgets('thêm, sửa giá và ngừng phí qua giao diện Admin', (tester) async {
    _phone(tester);
    final controller = InvoiceController(
      repository: InvoiceRepositoryImpl(InvoiceMockDataSource()),
    );
    addTearDown(controller.dispose);
    await tester.pumpWidget(
      MaterialApp(home: FeeCatalogPage(controller: controller)),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('fee-catalog-add')));
    await tester.pumpAndSettle();
    for (final entry in {
      'fee-code': 'TEST_FEE',
      'fee-name': 'Phí kiểm thử',
      'fee-price': '40000',
    }.entries) {
      await tester.ensureVisible(find.byKey(ValueKey(entry.key)));
      await tester.enterText(find.byKey(ValueKey(entry.key)), entry.value);
    }
    await tester.tap(find.byKey(const ValueKey('fee-save')));
    await tester.pumpAndSettle();
    final fee = controller.feeCatalog.singleWhere(
      (fee) => fee.code == 'TEST_FEE',
    );
    expect(fee.defaultUnitPrice, 40000);
    await tester.ensureVisible(find.byKey(ValueKey('fee-edit-${fee.id}')));
    await tester.tap(find.byKey(ValueKey('fee-edit-${fee.id}')));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const ValueKey('fee-price')));
    await tester.enterText(find.byKey(const ValueKey('fee-price')), '45000');
    await tester.tap(find.byKey(const ValueKey('fee-save')));
    await tester.pumpAndSettle();
    expect(
      controller.feeTypes
          .singleWhere((item) => item.id == fee.id)
          .defaultUnitPrice,
      45000,
    );
    await tester.ensureVisible(find.byKey(ValueKey('fee-active-${fee.id}')));
    await tester.tap(find.byKey(ValueKey('fee-active-${fee.id}')));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Ngừng áp dụng'));
    await tester.pumpAndSettle();
    expect(
      controller.feeCatalog.singleWhere((item) => item.id == fee.id).isActive,
      isFalse,
    );
    expect(controller.feeTypes.any((item) => item.id == fee.id), isFalse);
    expect(tester.takeException(), isNull);
  });

  testWidgets('form phí chặn mã sai và giá bằng không', (tester) async {
    _phone(tester);
    final controller = InvoiceController(
      repository: InvoiceRepositoryImpl(InvoiceMockDataSource()),
    );
    addTearDown(controller.dispose);
    await tester.pumpWidget(
      MaterialApp(home: FeeCatalogPage(controller: controller)),
    );
    await tester.pumpAndSettle();
    final before = controller.feeCatalog.length;
    await tester.tap(find.byKey(const ValueKey('fee-catalog-add')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('fee-code')), 'bad code');
    await tester.enterText(find.byKey(const ValueKey('fee-name')), 'Phí thử');
    await tester.ensureVisible(find.byKey(const ValueKey('fee-price')));
    await tester.enterText(find.byKey(const ValueKey('fee-price')), '0');
    await tester.tap(find.byKey(const ValueKey('fee-save')));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsOneWidget);
    expect(controller.feeCatalog.length, before);
    expect(
      find.text('Nhập số nguyên từ 1 đến 999.999.999 đồng.'),
      findsOneWidget,
    );
  });

  testWidgets('đổi căn hộ cập nhật diện tích, đơn giá không nhập tay', (
    tester,
  ) async {
    _phone(tester);
    InvoiceFormData? result;
    await _editor(
      tester,
      fees: const [
        FeeType(
          id: 'management',
          code: 'MANAGEMENT_FEE',
          name: 'Phí quản lý',
          calculationType: FeeCalculationType.byArea,
          defaultUnitPrice: 12000,
        ),
      ],
      onDone: (value) => result = value,
    );
    await tester.tap(find.byKey(const ValueKey('invoice-apartment')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('A-102 · Test').last);
    await tester.pumpAndSettle();
    final price = tester.widget<TextField>(
      find.descendant(
        of: find.byKey(const ValueKey('invoice-unit-price-0')),
        matching: find.byType(TextField),
      ),
    );
    expect(price.readOnly, isTrue);
    await tester.ensureVisible(find.text('Lưu bản nháp'));
    await tester.tap(find.text('Lưu bản nháp'));
    await tester.pumpAndSettle();
    expect(result?.items.single.quantity, 80);
    expect(result?.items.single.amount, 960000);
  });

  testWidgets('không tự đưa phí gửi xe vào hóa đơn mới', (tester) async {
    _phone(tester);
    InvoiceFormData? result;
    await _editor(
      tester,
      fees: const [
        FeeType(
          id: 'parking',
          code: 'PARKING_FEE',
          name: 'Phí gửi xe',
          calculationType: FeeCalculationType.byQuantity,
          defaultUnitPrice: 150000,
        ),
      ],
      onDone: (value) => result = value,
    );
    await tester.tap(find.text('Lưu bản nháp'));
    await tester.pumpAndSettle();
    expect(result, isNull);
    expect(
      find.text('Hóa đơn phải có ít nhất một khoản phí hợp lệ.'),
      findsOneWidget,
    );
    await tester.ensureVisible(find.text('Thêm khoản phí'));
    await tester.tap(find.text('Thêm khoản phí'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Lưu bản nháp'));
    await tester.pumpAndSettle();
    expect(result?.items.single.feeTypeId, 'parking');
    expect(result?.items.single.amount, 150000);
  });

  testWidgets(
    'đổi từ diện tích sang gửi xe không mang theo số m² thành số xe',
    (tester) async {
      _phone(tester);
      InvoiceFormData? result;
      await _editor(
        tester,
        fees: const [
          FeeType(
            id: 'management',
            code: 'MANAGEMENT_FEE',
            name: 'Phí quản lý',
            calculationType: FeeCalculationType.byArea,
            defaultUnitPrice: 12000,
          ),
          FeeType(
            id: 'parking',
            code: 'PARKING_FEE',
            name: 'Phí gửi xe',
            calculationType: FeeCalculationType.byQuantity,
            defaultUnitPrice: 150000,
          ),
        ],
        onDone: (value) => result = value,
      );
      final choice = find.byKey(const ValueKey('invoice-fee-type-0'));
      await tester.ensureVisible(choice);
      await tester.tap(choice);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Phí gửi xe').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Lưu bản nháp'));
      await tester.pumpAndSettle();
      expect(result?.items.single.quantity, 1);
      expect(result?.items.single.amount, 150000);
    },
  );

  testWidgets('lập được hóa đơn chỉ có dịch vụ, không tự thêm phí khác', (
    tester,
  ) async {
    _phone(tester);
    InvoiceFormData? result;
    await _editor(
      tester,
      fees: const [],
      services: [
        UnbilledServiceCharge(
          id: 'service-1',
          code: 'DV-01',
          apartmentId: 'a1',
          requestedById: 'resident',
          serviceName: 'Vệ sinh',
          quantity: 2,
          unitPrice: 35000,
          completedAt: DateTime.now().subtract(const Duration(days: 1)),
        ),
      ],
      onDone: (value) => result = value,
    );
    final service = find.widgetWithText(CheckboxListTile, 'Vệ sinh');
    await tester.ensureVisible(service);
    await tester.tap(service);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Lưu bản nháp'));
    await tester.pumpAndSettle();
    expect(result?.items.single.serviceRequestId, 'service-1');
    expect(result?.items.single.amount, 70000);
    expect(tester.takeException(), isNull);
  });
}

void _phone(WidgetTester tester) {
  tester.view.physicalSize = const Size(430, 930);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}

Future<void> _editor(
  WidgetTester tester, {
  required List<FeeType> fees,
  List<UnbilledServiceCharge> services = const [],
  required ValueChanged<InvoiceFormData?> onDone,
}) async {
  const apartments = [
    Apartment(
      id: 'a1',
      code: 'A-101',
      buildingName: 'Test',
      floor: 1,
      area: 72,
      bedrooms: 2,
      status: ApartmentStatus.occupied,
    ),
    Apartment(
      id: 'a2',
      code: 'A-102',
      buildingName: 'Test',
      floor: 1,
      area: 80,
      bedrooms: 2,
      status: ApartmentStatus.occupied,
    ),
  ];
  final memberships = [
    for (final apartment in apartments)
      ApartmentMembership(
        id: apartment.id,
        apartmentId: apartment.id,
        residentId: 'resident',
        type: MembershipType.owner,
        startDate: DateTime(2020),
        status: MembershipStatus.active,
      ),
  ];
  await tester.pumpWidget(
    MaterialApp(
      home: Builder(
        builder: (context) => Scaffold(
          body: TextButton(
            onPressed: () async => onDone(
              await showInvoiceEditorDialog(
                context,
                apartments: apartments,
                memberships: memberships,
                residents: const [
                  Resident(
                    id: 'resident',
                    fullName: 'Test resident',
                    phone: '',
                    email: 'resident@example.invalid',
                  ),
                ],
                feeTypes: fees,
                unbilledServices: services,
              ),
            ),
            child: const Text('Tạo'),
          ),
        ),
      ),
    ),
  );
  await tester.tap(find.text('Tạo'));
  await tester.pumpAndSettle();
}
