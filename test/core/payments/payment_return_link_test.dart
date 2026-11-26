import 'package:flutter_test/flutter_test.dart';
import 'package:homie/core/payments/payment_return_link.dart';

void main() {
  test('nhận đúng mã hóa đơn từ liên kết quay về Homie', () {
    expect(
      invoiceIdFromPaymentReturn(
        'homie://payment-result?invoiceId=72000000-0000-4000-8000-000000000001',
      ),
      '72000000-0000-4000-8000-000000000001',
    );
  });

  test('nhận hóa đơn khi quay về Homie Web', () {
    expect(
      invoiceIdFromWebPaymentReturn(
        Uri.parse(
          'http://localhost:7357/?paymentInvoiceId=72000000-0000-4000-8000-000000000001',
        ),
      ),
      '72000000-0000-4000-8000-000000000001',
    );
  });

  test('không nhận mã sai cấu trúc hoặc tham số bị lặp', () {
    const id = '72000000-0000-4000-8000-000000000001';
    for (final query in [
      'paymentInvoiceId=------------------------------------',
      'paymentInvoiceId=$id&paymentInvoiceId=$id',
      'invoiceId=$id',
    ]) {
      expect(
        invoiceIdFromWebPaymentReturn(
          Uri.parse('https://homie.example/?$query'),
        ),
        isNull,
      );
    }
    expect(
      invoiceIdFromPaymentReturn(
        'homie://payment-result?invoiceId=$id&invoiceId=$id',
      ),
      isNull,
    );
    expect(
      invoiceIdFromPaymentReturn('homie://payment-result/other?invoiceId=$id'),
      isNull,
    );
    expect(
      invoiceIdFromWebPaymentReturn(
        Uri.parse('homie://payment-result?paymentInvoiceId=$id'),
      ),
      isNull,
    );
  });

  test('bỏ qua liên kết khác và mã hóa đơn không hợp lệ', () {
    expect(invoiceIdFromPaymentReturn('https://example.com/'), isNull);
    expect(invoiceIdFromPaymentReturn('homie://payment-result'), isNull);
    expect(
      invoiceIdFromPaymentReturn('homie://payment-result?invoiceId=abc'),
      isNull,
    );
  });
}
