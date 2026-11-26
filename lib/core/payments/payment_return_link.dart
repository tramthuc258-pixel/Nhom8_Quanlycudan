String? invoiceIdFromPaymentReturn(String? link) {
  final uri = Uri.tryParse(link ?? '');
  if (uri == null || uri.scheme != 'homie' || uri.host != 'payment-result') {
    return null;
  }
  if (uri.userInfo.isNotEmpty ||
      uri.hasPort ||
      uri.path.isNotEmpty ||
      uri.hasFragment) {
    return null;
  }
  return _invoiceId(uri, 'invoiceId');
}

String? invoiceIdFromWebPaymentReturn(Uri uri) {
  if (uri.scheme != 'http' && uri.scheme != 'https') return null;
  return _invoiceId(uri, 'paymentInvoiceId');
}

String? _invoiceId(Uri uri, String parameter) {
  final values = uri.queryParametersAll[parameter];
  if (values == null || values.length != 1) return null;
  final value = values.single;
  return RegExp(
        r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',
      ).hasMatch(value)
      ? value
      : null;
}
