import 'package:flutter/foundation.dart';

/// Feature state belongs to one signed-in session. Late API completions may
/// finish after that session closes, but must not notify disposed widgets.
class FeatureController extends ChangeNotifier {
  bool _disposed = false;

  @protected
  bool get isDisposed => _disposed;

  @override
  void notifyListeners() {
    if (!_disposed) super.notifyListeners();
  }

  @override
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    super.dispose();
  }
}
