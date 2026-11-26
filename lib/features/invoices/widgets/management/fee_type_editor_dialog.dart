import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../models/fee_type.dart';

Future<FeeTypeDraft?> showFeeTypeEditor(BuildContext context, {FeeType? fee}) =>
    showDialog<FeeTypeDraft>(
      context: context,
      barrierDismissible: false,
      builder: (_) => _FeeTypeEditor(fee: fee),
    );

class _FeeTypeEditor extends StatefulWidget {
  const _FeeTypeEditor({this.fee});
  final FeeType? fee;
  @override
  State<_FeeTypeEditor> createState() => _FeeTypeEditorState();
}

class _FeeTypeEditorState extends State<_FeeTypeEditor> {
  final _form = GlobalKey<FormState>();
  late final TextEditingController _code;
  late final TextEditingController _name;
  late final TextEditingController _description;
  late final TextEditingController _price;
  late FeeCalculationType _type;
  late bool _active;

  @override
  void initState() {
    super.initState();
    final fee = widget.fee;
    _code = TextEditingController(text: fee?.code ?? '');
    _name = TextEditingController(text: fee?.name ?? '');
    _description = TextEditingController(text: fee?.description ?? '');
    _price = TextEditingController(
      text: fee?.defaultUnitPrice.toStringAsFixed(0) ?? '',
    );
    _type = fee?.calculationType ?? FeeCalculationType.fixed;
    _active = fee?.isActive ?? true;
  }

  @override
  void dispose() {
    for (final controller in [_code, _name, _description, _price]) {
      controller.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final used = widget.fee?.hasInvoiceItems == true;
    return AlertDialog(
      title: Text(widget.fee == null ? 'Thêm loại phí' : 'Chỉnh sửa loại phí'),
      content: SizedBox(
        width: 500,
        child: SingleChildScrollView(
          child: Form(
            key: _form,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextFormField(
                  key: const ValueKey('fee-code'),
                  controller: _code,
                  readOnly: widget.fee != null,
                  maxLength: 30,
                  textCapitalization: TextCapitalization.characters,
                  decoration: const InputDecoration(
                    labelText: 'Mã loại phí',
                    hintText: 'Ví dụ: PARKING_FEE',
                  ),
                  validator: (value) =>
                      RegExp(r'^[A-Z][A-Z0-9_]{1,29}$')
                          .hasMatch((value ?? '').trim().toUpperCase())
                      ? null
                      : 'Nhập 2–30 ký tự: chữ cái, số hoặc dấu gạch dưới.',
                ),
                const SizedBox(height: 12),
                TextFormField(
                  key: const ValueKey('fee-name'),
                  controller: _name,
                  maxLength: 150,
                  decoration: const InputDecoration(labelText: 'Tên khoản phí'),
                  validator: (value) => (value?.trim().length ?? 0) >= 2
                      ? null
                      : 'Nhập tên từ 2 ký tự.',
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<FeeCalculationType>(
                  key: const ValueKey('fee-type'),
                  initialValue: _type,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Cách tính'),
                  items: [
                    for (final type in FeeCalculationType.values)
                      DropdownMenuItem(value: type, child: Text(type.label)),
                  ],
                  onChanged: used
                      ? null
                      : (value) => setState(() => _type = value!),
                ),
                if (used)
                  const Padding(
                    padding: EdgeInsets.only(top: 6),
                    child: Text(
                      'Đã có trên hóa đơn. Cách tính được giữ để bảo toàn lịch sử.',
                    ),
                  ),
                const SizedBox(height: 18),
                TextFormField(
                  key: const ValueKey('fee-price'),
                  controller: _price,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  decoration: InputDecoration(
                    labelText: 'Đơn giá (đồng)',
                    helperText: switch (_type) {
                      FeeCalculationType.fixed => 'Số tiền cho một kỳ thu phí.',
                      FeeCalculationType.byArea => 'Số tiền cho mỗi m² căn hộ.',
                      FeeCalculationType.byQuantity => 'Số tiền cho mỗi đơn vị, ví dụ mỗi xe hoặc mỗi m³ nước.',
                    },
                    helperMaxLines: 2,
                  ),
                  validator: (value) {
                    final price = int.tryParse(value ?? '') ?? 0;
                    return price >= 1 && price <= 999999999
                        ? null
                        : 'Nhập số nguyên từ 1 đến 999.999.999 đồng.';
                  },
                ),
                const SizedBox(height: 18),
                TextFormField(
                  key: const ValueKey('fee-description'),
                  controller: _description,
                  maxLength: 500,
                  minLines: 2,
                  maxLines: 4,
                  decoration: const InputDecoration(
                    labelText: 'Mô tả và đơn vị tính',
                  ),
                ),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Đang áp dụng'),
                  subtitle: const Text('Được chọn khi lập hóa đơn mới.'),
                  value: _active,
                  onChanged: (value) => setState(() => _active = value),
                ),
                const Text(
                  'Giá mới áp dụng cho hóa đơn lập sau đó. Số tiền trên hóa đơn cũ được giữ nguyên.',
                ),
              ],
            ),
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Hủy'),
        ),
        FilledButton(
          key: const ValueKey('fee-save'),
          onPressed: () {
            if (!_form.currentState!.validate()) return;
            Navigator.pop(
              context,
              FeeTypeDraft(
                code: _code.text,
                name: _name.text,
                description: _description.text,
                calculationType: _type,
                defaultUnitPrice: double.parse(_price.text),
                isActive: _active,
              ),
            );
          },
          child: const Text('Lưu loại phí'),
        ),
      ],
    );
  }
}
