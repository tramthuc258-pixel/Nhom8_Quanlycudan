import { renderVnpayReturnPage } from '../src/views/vnpay-return-page';

describe('VNPAY return page', () => {
  it('hiển thị hóa đơn và liên kết mở lại Homie sau thanh toán', () => {
    const html = renderVnpayReturnPage({
      RspCode: '00',
      Message: 'Confirm success',
      successful: true,
      invoiceId: '72000000-0000-4000-8000-000000000001',
      invoiceCode: 'HD-202610-INIT01',
      amount: 1384000,
    });

    expect(html).toContain('Thanh toán thành công');
    expect(html).toContain('1.384.000 đ');
    expect(html).toContain('Mở ứng dụng Homie');
    expect(html).toContain(
      'homie://payment-result?invoiceId=72000000-0000-4000-8000-000000000001',
    );
    expect(html).toContain('Chọn Homie trên Android');
  });

  it('ẩn dữ liệu hóa đơn không an toàn khỏi HTML', () => {
    const html = renderVnpayReturnPage({
      RspCode: '97',
      Message: 'Invalid checksum',
      successful: false,
      invoiceCode: '<img src=x onerror=alert(1)>',
    });

    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('data-auto-open');
  });

  it('quay về địa chỉ Homie Web cấu hình sẵn với mã hóa đơn', () => {
    const html = renderVnpayReturnPage({
      RspCode: '00', Message: 'Confirm success', successful: true,
      invoiceId: '72000000-0000-4000-8000-000000000001',
    }, { webUrl: 'https://homie.example/?lang=vi&paymentInvoiceId=old', sandbox: true });
    expect(html).toContain('id="return-web"');
    expect(html).toContain('https://homie.example/?lang=vi&amp;paymentInvoiceId=72000000-0000-4000-8000-000000000001');
    expect(html).not.toContain('paymentInvoiceId=old');
    expect(html).toContain('Không phát sinh tiền thật');
  });

  it.each(['javascript:alert(1)', 'https://user:secret@homie.example/', 'invalid']) (
    'không tạo nút web từ cấu hình URL không an toàn: %s', (webUrl) => {
      const html = renderVnpayReturnPage({
        RspCode: '97', Message: 'Invalid checksum', successful: false,
      }, { webUrl });
      expect(html).not.toContain('id="return-web"');
      expect(html).not.toContain(webUrl);
    },
  );

  it('không gắn nhãn Sandbox cho cấu hình thanh toán thường', () => {
    const html = renderVnpayReturnPage({
      RspCode: '00', Message: 'Confirm success', successful: true,
    }, { sandbox: false });
    expect(html).not.toContain('Không phát sinh tiền thật');
    expect(html).not.toContain('VNPAY Sandbox');
  });
});
