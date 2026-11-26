import 'package:flutter/material.dart';

import '../../../../core/widgets/confirm_dialog.dart';
import '../../controllers/invoice_controller.dart';
import '../../models/fee_type.dart';
import '../../widgets/management/fee_type_editor_dialog.dart';
import '../../widgets/management/invoice_management_widgets.dart';

class FeeCatalogPage extends StatefulWidget {
  const FeeCatalogPage({required this.controller, super.key});
  final InvoiceController controller;
  @override
  State<FeeCatalogPage> createState() => _FeeCatalogPageState();
}

class _FeeCatalogPageState extends State<FeeCatalogPage> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) widget.controller.loadFeeCatalog();
    });
  }

  bool get _busy =>
      widget.controller.loadingFeeCatalog || widget.controller.savingFee;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.controller,
    builder: (context, _) {
      final controller = widget.controller;
      return Scaffold(
        appBar: AppBar(
          title: const Text('Danh mục phí'),
          actions: [
            IconButton(
              key: const ValueKey('fee-catalog-add'),
              tooltip: 'Thêm loại phí',
              onPressed: _busy ? null : () => _edit(),
              icon: const Icon(Icons.add_rounded),
            ),
            IconButton(
              tooltip: 'Tải lại danh mục',
              onPressed: _busy ? null : controller.loadFeeCatalog,
              icon: const Icon(Icons.refresh_rounded),
            ),
          ],
        ),
        body: SafeArea(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 920),
              child: Column(
                children: [
                  if (_busy) const LinearProgressIndicator(),
                  const Padding(
                    padding: EdgeInsets.all(16),
                    child: Text(
                      'Quản lý đơn giá và các khoản được chọn khi lập hóa đơn. Ngừng áp dụng một loại phí vẫn giữ nguyên hóa đơn cũ.',
                    ),
                  ),
                  if (controller.feeCatalogError case final error?)
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: Text(
                        error,
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.error,
                        ),
                      ),
                    ),
                  Expanded(
                    child: controller.feeCatalog.isEmpty
                        ? Center(
                            child: Text(
                              controller.loadingFeeCatalog
                                  ? 'Đang tải danh mục…'
                                  : 'Chưa có loại phí. Nhấn + để thêm.',
                            ),
                          )
                        : ListView.builder(
                            padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                            itemCount: controller.feeCatalog.length,
                            itemBuilder: (context, index) {
                              final fee = controller.feeCatalog[index];
                              return Card(
                                child: Padding(
                                  padding: const EdgeInsets.all(16),
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Row(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Expanded(
                                            child: Column(
                                              crossAxisAlignment:
                                                  CrossAxisAlignment.start,
                                              children: [
                                                Text(
                                                  fee.name,
                                                  style: Theme.of(context)
                                                      .textTheme
                                                      .titleMedium,
                                                ),
                                                Text(
                                                  fee.code,
                                                  style: Theme.of(context)
                                                      .textTheme
                                                      .bodySmall,
                                                ),
                                              ],
                                            ),
                                          ),
                                          IconButton(
                                            key: ValueKey('fee-edit-${fee.id}'),
                                            tooltip: 'Chỉnh sửa loại phí',
                                            onPressed: _busy
                                                ? null
                                                : () => _edit(fee),
                                            icon: const Icon(
                                              Icons.edit_outlined,
                                            ),
                                          ),
                                        ],
                                      ),
                                      Text(
                                        '${formatVnd(fee.defaultUnitPrice)} · ${fee.calculationType.label}',
                                      ),
                                      if (fee.description?.isNotEmpty == true)
                                        Padding(
                                          padding: const EdgeInsets.only(
                                            top: 6,
                                          ),
                                          child: Text(fee.description!),
                                        ),
                                      SwitchListTile(
                                        key: ValueKey('fee-active-${fee.id}'),
                                        contentPadding: EdgeInsets.zero,
                                        title: Text(
                                          fee.isActive
                                              ? 'Đang áp dụng'
                                              : 'Đã ngừng áp dụng',
                                        ),
                                        value: fee.isActive,
                                        onChanged: _busy
                                            ? null
                                            : (value) => _toggle(fee, value),
                                      ),
                                    ],
                                  ),
                                ),
                              );
                            },
                          ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    },
  );

  Future<void> _edit([FeeType? fee]) async {
    final draft = await showFeeTypeEditor(context, fee: fee);
    if (draft == null || !mounted) return;
    final success = await widget.controller.saveFeeType(draft, id: fee?.id);
    if (mounted) {
      _message(
        success,
        fee == null ? 'Đã thêm loại phí.' : 'Đã cập nhật loại phí.',
      );
    }
  }

  Future<void> _toggle(FeeType fee, bool active) async {
    if (!active) {
      final confirmed = await showConfirmDialog(
        context,
        title: 'Ngừng áp dụng loại phí?',
        message:
            '${fee.name} sẽ không còn được chọn khi lập hóa đơn mới. Hóa đơn cũ giữ nguyên.',
        confirmLabel: 'Ngừng áp dụng',
      );
      if (!confirmed || !mounted) return;
    }
    final success = await widget.controller.saveFeeType(
      FeeTypeDraft.fromFee(fee, isActive: active),
      id: fee.id,
    );
    if (mounted) {
      _message(
        success,
        active ? 'Đã áp dụng lại loại phí.' : 'Đã ngừng áp dụng loại phí.',
      );
    }
  }

  void _message(bool success, String message) => ScaffoldMessenger.of(context)
      .showSnackBar(
        SnackBar(
          content: Text(
            success
                ? message
                : widget.controller.feeCatalogError ??
                      'Không thể lưu loại phí.',
          ),
        ),
      );
}
