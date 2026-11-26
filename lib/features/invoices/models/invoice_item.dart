class InvoiceItem {
  const InvoiceItem({
    required this.id,
    required this.name,
    required this.quantity,
    required this.unitPrice,
    this.feeTypeId,
    this.serviceRequestId,
    this.feeTypeCode,
    this.feeTypeDescription,
    this.source = 'manual',
    this.calculationType = 'manual',
    this.calculationDescription,
    this.billedAmount,
  });

  final String id;
  final String name;
  final double quantity;
  final double unitPrice;
  final String? feeTypeId;
  final String? serviceRequestId;
  final String? feeTypeCode;
  final String? feeTypeDescription;
  final String source;
  final String calculationType;
  final String? calculationDescription;
  final double? billedAmount;

  double get amount => billedAmount ?? calculateAmount(quantity, unitPrice);

  // Database quantities/prices have two decimal places. Multiply their scaled
  // integers so binary floating point cannot turn e.g. 0.29 × 50 into 14 VND.
  static double calculateAmount(double quantity, double unitPrice) {
    final scaledQuantity = quantity * 100;
    final scaledPrice = unitPrice * 100;
    if (!scaledQuantity.isFinite ||
        !scaledPrice.isFinite ||
        quantity <= 0 ||
        unitPrice <= 0) {
      return 0;
    }
    final product =
        BigInt.from(scaledQuantity.round()) * BigInt.from(scaledPrice.round());
    final rounded = (product + BigInt.from(5000)) ~/ BigInt.from(10000);
    final amount = rounded.toDouble();
    return amount.isFinite ? amount : 0;
  }

  InvoiceItem copyWith({
    String? id,
    String? name,
    double? quantity,
    double? unitPrice,
    String? feeTypeId,
    String? serviceRequestId,
    String? feeTypeCode,
    String? feeTypeDescription,
    String? source,
    String? calculationType,
    String? calculationDescription,
  }) {
    return InvoiceItem(
      id: id ?? this.id,
      name: name ?? this.name,
      quantity: quantity ?? this.quantity,
      unitPrice: unitPrice ?? this.unitPrice,
      feeTypeId: feeTypeId ?? this.feeTypeId,
      serviceRequestId: serviceRequestId ?? this.serviceRequestId,
      feeTypeCode: feeTypeCode ?? this.feeTypeCode,
      feeTypeDescription: feeTypeDescription ?? this.feeTypeDescription,
      source: source ?? this.source,
      calculationType: calculationType ?? this.calculationType,
      calculationDescription:
          calculationDescription ?? this.calculationDescription,
      billedAmount: quantity == null && unitPrice == null ? billedAmount : null,
    );
  }

  @override
  bool operator ==(Object other) {
    return identical(this, other) ||
        other is InvoiceItem &&
            other.id == id &&
            other.name == name &&
            other.quantity == quantity &&
            other.unitPrice == unitPrice &&
            other.billedAmount == billedAmount &&
            other.feeTypeId == feeTypeId &&
            other.serviceRequestId == serviceRequestId &&
            other.feeTypeCode == feeTypeCode &&
            other.feeTypeDescription == feeTypeDescription &&
            other.source == source &&
            other.calculationType == calculationType &&
            other.calculationDescription == calculationDescription;
  }

  @override
  int get hashCode => Object.hash(
    id,
    name,
    quantity,
    unitPrice,
    billedAmount,
    feeTypeId,
    serviceRequestId,
    feeTypeCode,
    feeTypeDescription,
    source,
    calculationType,
    calculationDescription,
  );
}
