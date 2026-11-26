enum FeeCalculationType { fixed, byArea, byQuantity }

extension FeeCalculationLabel on FeeCalculationType {
  String get label => switch (this) {
    FeeCalculationType.fixed => 'Cố định mỗi kỳ',
    FeeCalculationType.byArea => 'Theo diện tích (m²)',
    FeeCalculationType.byQuantity => 'Theo số lượng',
  };
}

class FeeType {
  const FeeType({
    required this.id,
    required this.code,
    required this.name,
    required this.calculationType,
    required this.defaultUnitPrice,
    this.description,
    this.isActive = true,
    this.hasInvoiceItems = false,
  });

  factory FeeType.fromMap(Map<String, Object?> map) => FeeType(
    id: map['id']! as String,
    code: map['code']! as String,
    name: map['name']! as String,
    description: map['description'] as String?,
    calculationType: _feeCalculationTypeFromApi(map['calculationType']),
    defaultUnitPrice: (map['defaultUnitPrice']! as num).toDouble(),
    isActive: map['isActive'] as bool? ?? true,
    hasInvoiceItems: map['hasInvoiceItems'] as bool? ?? false,
  );

  final String id;
  final String code;
  final String name;
  final String? description;
  final FeeCalculationType calculationType;
  final double defaultUnitPrice;
  final bool isActive;
  final bool hasInvoiceItems;
}

class FeeTypeDraft {
  const FeeTypeDraft({
    required this.code,
    required this.name,
    required this.calculationType,
    required this.defaultUnitPrice,
    required this.isActive,
    this.description,
  });

  factory FeeTypeDraft.fromFee(FeeType fee, {bool? isActive}) => FeeTypeDraft(
    code: fee.code,
    name: fee.name,
    description: fee.description,
    calculationType: fee.calculationType,
    defaultUnitPrice: fee.defaultUnitPrice,
    isActive: isActive ?? fee.isActive,
  );

  final String code;
  final String name;
  final String? description;
  final FeeCalculationType calculationType;
  final double defaultUnitPrice;
  final bool isActive;

  Map<String, Object?> toMap({required bool includeCode}) => {
    if (includeCode) 'code': code.trim().toUpperCase(),
    'name': name.trim(),
    'description': description?.trim() ?? '',
    'calculationType': switch (calculationType) {
      FeeCalculationType.fixed => 'fixed',
      FeeCalculationType.byArea => 'by_area',
      FeeCalculationType.byQuantity => 'by_quantity',
    },
    'defaultUnitPrice': defaultUnitPrice,
    'isActive': isActive,
  };
}

FeeCalculationType _feeCalculationTypeFromApi(Object? value) {
  return switch (value?.toString().trim().toLowerCase()) {
    'fixed' => FeeCalculationType.fixed,
    'by_area' || 'byarea' => FeeCalculationType.byArea,
    'by_quantity' || 'byquantity' => FeeCalculationType.byQuantity,
    final value => throw FormatException('Kiểu tính phí không hợp lệ: $value'),
  };
}
