enum TemporaryStayStatus {
  pending,
  approved,
  checkedIn,
  checkedOut,
  rejected,
  cancelled,
  expired;

  static TemporaryStayStatus fromApi(String value) => switch (value) {
    'checked_in' => checkedIn,
    'checked_out' => checkedOut,
    _ => values.byName(value),
  };

  String get label => switch (this) {
    pending => 'Chờ duyệt',
    approved => 'Đã duyệt',
    checkedIn => 'Đang lưu trú',
    checkedOut => 'Đã rời tòa',
    rejected => 'Từ chối',
    cancelled => 'Đã hủy',
    expired => 'Hết hạn',
  };
}
