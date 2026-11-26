import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:homie/core/enums/user_role.dart';
import 'package:homie/core/network/api_client.dart';
import 'package:homie/dependencies.dart';
import 'package:homie/features/auth/models/user.dart';
import 'package:homie/features/security_incidents/screens/security_incident_page.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  testWidgets('báo lỗi ngay trên form, sửa nội dung rồi gửi được sự cố', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(400, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final items = <Map<String, Object?>>[];
    var posts = 0;
    final client = ApiClient(
      baseUrl: 'http://localhost:7000/api',
      client: MockClient((request) async {
        expect(request.url.path, '/api/security-incidents');
        if (request.method == 'GET') {
          return http.Response(
            jsonEncode({'items': items}),
            200,
            headers: {'content-type': 'application/json; charset=utf-8'},
          );
        }
        posts++;
        final body = jsonDecode(request.body) as Map<String, dynamic>;
        expect(body['apartmentId'], 'apartment-001');
        expect(body['type'], 'NOISE');
        expect(body['title'], 'Tiếng ồn hành lang');
        expect(body['description'], 'Tiếng nhạc lớn kéo dài ngoài hành lang.');
        expect(body['location'], 'Tầng 3');
        expect(DateTime.parse(body['occurredAt'] as String).isUtc, isTrue);
        final item = <String, Object?>{
          ...body,
          'id': 'incident-created',
          'code': 'AN-TEST-NEW',
          'buildingName': 'Homie A',
          'apartmentCode': 'A-0101',
          'reportedById': 'resident-001',
          'reportedByName': 'Cư dân kiểm thử',
          'type': 'noise',
          'status': 'reported',
          'createdAt': body['occurredAt'],
          'updatedAt': body['occurredAt'],
        };
        items.add(item);
        return http.Response(
          jsonEncode(item),
          201,
          headers: {'content-type': 'application/json; charset=utf-8'},
        );
      }),
    )..accessToken = 'test-token';
    final dependencies = AppDependencies.create(
      useMockData: true,
      client: client,
    );
    addTearDown(dependencies.dispose);
    await tester.runAsync(dependencies.apartmentMembershipController.load);
    await tester.pumpWidget(
      MaterialApp(
        home: SecurityIncidentPage(
          controller: dependencies.securityIncidentController,
          membershipController: dependencies.apartmentMembershipController,
          user: const User(
            id: 'resident-001',
            fullName: 'Cư dân kiểm thử',
            email: 'resident@example.test',
            role: UserRole.resident,
          ),
          managementMode: false,
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Báo sự cố'));
    await tester.pumpAndSettle();
    final fields = find.descendant(
      of: find.byType(AlertDialog),
      matching: find.byType(TextField),
    );
    await tester.enterText(fields.at(0), 'Ồn');
    await tester.enterText(fields.at(1), 'Nhạc lớn');
    await tester.enterText(fields.at(2), 'Tầng 3');
    await tester.tap(find.text('Gửi phản ánh'));
    await tester.pumpAndSettle();
    expect(find.text('Tiêu đề cần ít nhất 5 ký tự.'), findsOneWidget);
    expect(find.text('Mô tả cần ít nhất 10 ký tự.'), findsOneWidget);
    expect(posts, 0);
    expect(find.byType(AlertDialog), findsOneWidget);
    await tester.enterText(fields.at(0), '  Tiếng ồn hành lang  ');
    await tester.enterText(
      fields.at(1),
      '  Tiếng nhạc lớn kéo dài ngoài hành lang.  ',
    );
    await tester.ensureVisible(find.text('Gửi phản ánh'));
    await tester.tap(find.text('Gửi phản ánh'));
    await tester.pumpAndSettle();
    expect(posts, 1);
    expect(dependencies.securityIncidentController.errorMessage, isNull);
    expect(find.byType(AlertDialog), findsNothing);
    expect(find.text('Tiếng ồn hành lang'), findsOneWidget);
    expect(find.text('Đã gửi phản ánh đến bộ phận an ninh.'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
