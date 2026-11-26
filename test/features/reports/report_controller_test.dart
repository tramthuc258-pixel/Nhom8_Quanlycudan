import 'package:flutter_test/flutter_test.dart';
import 'package:homie/dependencies.dart';
import 'package:homie/features/reports/controllers/report_controller.dart';
import 'package:homie/features/reports/models/management_report.dart';

void main() {
  test('báo cáo không đếm cư trú chưa đến ngày hiệu lực', () async {
    final dependencies = AppDependencies.create(useMockData: true);
    addTearDown(dependencies.dispose);
    final controller = ReportController(
      apartmentController: dependencies.apartmentMembershipController,
      invoiceController: dependencies.invoiceController,
      maintenanceController: dependencies.maintenanceController,
      serviceController: dependencies.serviceController,
      amenityController: dependencies.amenityController,
      housingController: dependencies.housingController,
      now: DateTime(2000, 1, 1),
    );
    addTearDown(controller.dispose);
    await controller.load();
    expect(controller.errorMessage, isNull);
    expect(controller.report!.activeResidents, 0);
  });

  test('tổng hợp báo cáo quản lý từ các module hiện có', () async {
    final dependencies = AppDependencies.create(useMockData: true);
    addTearDown(dependencies.dispose);

    await dependencies.reportController.load();

    final report = dependencies.reportController.report;
    expect(dependencies.reportController.errorMessage, isNull);
    expect(report, isNotNull);
    expect(report!.totalApartments, greaterThan(0));
    expect(report.activeResidents, greaterThan(0));
    expect(report.totalInvoiceValue, greaterThan(0));
    expect(report.monthlyRevenue, hasLength(6));
  });

  test('đổi kỳ báo cáo tính lại số liệu nhưng giữ số căn hộ', () async {
    final dependencies = AppDependencies.create(useMockData: true);
    addTearDown(dependencies.dispose);
    final controller = dependencies.reportController;
    await controller.load();
    final apartmentCount = controller.report!.totalApartments;

    controller.setPeriod(ReportPeriod.last30Days);

    expect(controller.period, ReportPeriod.last30Days);
    expect(controller.report!.totalApartments, apartmentCount);
  });
}
