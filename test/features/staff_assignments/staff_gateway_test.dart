import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:homie/core/network/api_client.dart';
import 'package:homie/core/network/api_config.dart';
import 'package:homie/core/network/api_exception.dart';
import 'package:homie/features/staff_assignments/services/staff_assignment_api_data_source.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _building = <String, Object?>{
  'id': 'building-a',
  'code': 'A',
  'name': 'Fixture Tower A',
};
const _staff = <String, Object?>{
  'id': 'staff',
  'fullName': 'Fixture Staff',
  'email': 'staff@example.test',
  'status': 'LOCKED',
  'mustChangePassword': true,
  'roles': ['TECHNICIAN'],
  'buildings': [
    {..._building, 'assignmentId': 'assignment-a', 'isActive': false},
  ],
};

void main() {
  test(
    'Personnel Gateway preserves staff and both personal scope shapes',
    () async {
      var globalAccess = false;
      final sent = <http.Request>[];
      final client = ApiClient(
        baseUrl: ApiConfig.baseUrl,

        client: MockClient((request) async {
          sent.add(request);
          final data = request.url.path.endsWith('/me')
              ? {
                  'globalAccess': globalAccess,
                  'items': globalAccess
                      ? [_building]
                      : [
                          {
                            'id': 'assignment-a',
                            'isActive': true,
                            'building': _building,
                            'user': {'id': 'staff'},
                          },
                        ],
                }
              : {
                  'items': [
                    request.url.path.endsWith('/staff') ? _staff : _building,
                  ],
                };
          return http.Response(jsonEncode(data), 200);
        }),
      )..accessToken = 'shared-jwt';
      addTearDown(client.close);
      final source = StaffAssignmentApiDataSource(client);

      final staff = (await source.findStaff()).single;
      expect(staff.id, 'staff');
      expect(staff.fullName, 'Fixture Staff');
      expect(staff.email, 'staff@example.test');
      expect(staff.roles, ['TECHNICIAN']);
      expect(staff.isActive, isFalse);
      expect(staff.mustChangePassword, isTrue);
      expect(staff.buildings.single.assignmentId, 'assignment-a');
      expect(staff.buildings.single.isActive, isFalse);

      final personal = await source.findMyBuildings();
      expect(personal.globalAccess, isFalse);
      expect(personal.buildings.single.id, 'building-a');
      expect(personal.buildings.single.name, 'Fixture Tower A');
      expect(personal.buildings.single.assignmentId, 'assignment-a');
      expect(personal.buildings.single.isActive, isTrue);

      globalAccess = true;
      final admin = await source.findMyBuildings();
      expect(admin.globalAccess, isTrue);
      expect(admin.buildings.single.code, 'A');
      expect(admin.buildings.single.assignmentId, isNull);
      expect(admin.buildings.single.isActive, isTrue);

      expect(
        sent.every(
          (request) =>
              request.url.toString().startsWith(
                '${ApiConfig.baseUrl}/staff-building-assignments/',
              ) &&
              request.headers['authorization'] == 'Bearer shared-jwt',
        ),
        isTrue,
      );

      final buildings = await source.findBuildings();
      expect(buildings.single.code, 'A');
      expect(sent.last.url.toString(), '${ApiConfig.baseUrl}/buildings');
      expect(sent.last.headers['authorization'], 'Bearer shared-jwt');
    },
  );

  test(
    'Personnel Gateway keeps account commands and invitation responses',
    () async {
      final sent = <http.Request>[];
      var delivered = false;
      final client = ApiClient(
        baseUrl: ApiConfig.baseUrl,

        client: MockClient((request) async {
          sent.add(request);
          final invitation = {
            'emailDelivered': delivered,
            if (!delivered) 'developmentTemporaryPassword': 'fixture-temporary',
          };
          return http.Response(
            jsonEncode(
              request.url.path.endsWith('/reset-password')
                  ? {'success': true, ...invitation}
                  : {'item': _staff, 'invitation': invitation},
            ),
            200,
          );
        }),
      )..accessToken = 'shared-jwt';
      addTearDown(client.close);
      final source = StaffAssignmentApiDataSource(client);

      final invitation = await source.createStaff(
        fullName: 'Fixture Staff',
        email: 'staff@example.test',
        role: 'TECHNICIAN',
        buildingIds: const ['building-a', 'building-b'],
      );
      expect(sent.last.method, 'POST');
      expect(sent.last.url.path, '/api/staff-building-assignments/staff');
      expect(jsonDecode(sent.last.body), {
        'fullName': 'Fixture Staff',
        'email': 'staff@example.test',
        'role': 'TECHNICIAN',
        'buildingIds': ['building-a', 'building-b'],
      });
      expect(invitation.emailDelivered, isFalse);
      expect(invitation.temporaryPassword, 'fixture-temporary');

      await source.updateStaff(
        id: 'staff',
        fullName: 'Updated Fixture',
        role: 'SECURITY',
      );
      expect(sent.last.method, 'PATCH');
      expect(sent.last.url.path, '/api/staff-building-assignments/staff/staff');
      expect(jsonDecode(sent.last.body), {
        'fullName': 'Updated Fixture',
        'role': 'SECURITY',
      });

      for (final status in ['LOCKED', 'ACTIVE']) {
        await source.updateStatus(id: 'staff', status: status);
        expect(sent.last.method, 'PATCH');
        expect(
          sent.last.url.path,
          '/api/staff-building-assignments/staff/staff/status',
        );
        expect(jsonDecode(sent.last.body), {'status': status});
      }

      final reset = await source.resetPassword('staff');
      expect(sent.last.method, 'POST');
      expect(
        sent.last.url.path,
        '/api/staff-building-assignments/staff/staff/reset-password',
      );
      expect(sent.last.body, isEmpty);
      expect(reset.emailDelivered, isFalse);
      expect(reset.temporaryPassword, 'fixture-temporary');

      delivered = true;
      final deliveredInvitation = await source.createStaff(
        fullName: 'Second Fixture',
        email: 'second@example.test',
        role: 'MANAGEMENT',
        buildingIds: const [],
      );
      final deliveredReset = await source.resetPassword('staff');
      expect(deliveredInvitation.emailDelivered, isTrue);
      expect(deliveredInvitation.temporaryPassword, isNull);
      expect(deliveredReset.emailDelivered, isTrue);
      expect(deliveredReset.temporaryPassword, isNull);
      expect(
        sent.every(
          (request) =>
              request.url.toString().startsWith(
                '${ApiConfig.baseUrl}/staff-building-assignments/',
              ) &&
              request.headers['authorization'] == 'Bearer shared-jwt',
        ),
        isTrue,
      );
    },
  );

  test(
    'Personnel assignment writes, query routing and canonical paths hold',
    () async {
      final sent = <http.Request>[];
      final client = ApiClient(
        baseUrl: ApiConfig.baseUrl,

        client: MockClient((request) async {
          sent.add(request);
          return http.Response('{}', 200);
        }),
      )..accessToken = 'shared-jwt';
      addTearDown(client.close);
      final source = StaffAssignmentApiDataSource(client);

      await source.assign(userId: 'staff', buildingId: 'building-a');
      expect(sent.last.method, 'POST');
      expect(sent.last.url.path, '/api/staff-building-assignments');
      expect(jsonDecode(sent.last.body), {
        'userId': 'staff',
        'buildingId': 'building-a',
      });

      await source.end('assignment-a');
      expect(sent.last.method, 'PATCH');
      expect(
        sent.last.url.path,
        '/api/staff-building-assignments/assignment-a/end',
      );
      expect(sent.last.body, isEmpty);

      await client.get('/staff-building-assignments?limit=10&isActive=true');
      expect(sent.last.url.path, '/api/staff-building-assignments');
      expect(sent.last.url.queryParameters, {
        'limit': '10',
        'isActive': 'true',
      });
      expect(
        sent.every(
          (request) =>
              request.url.toString().startsWith(
                '${ApiConfig.baseUrl}/staff-building-assignments',
              ) &&
              request.headers['authorization'] == 'Bearer shared-jwt',
        ),
        isTrue,
      );

      for (final path in [
        '/staff-building-assignments-archive',
        '/staff-building-assignment',
        '/buildings-archive',
      ]) {
        await client.get(path);
        expect(sent.last.url.toString(), '${ApiConfig.baseUrl}$path');
        expect(sent.last.headers['authorization'], 'Bearer shared-jwt');
      }
    },
  );

  test(
    'Personnel unavailable scope does not fall back to another origin',
    () async {
      final sent = <Uri>[];
      final client = ApiClient(
        baseUrl: ApiConfig.baseUrl,

        client: MockClient((request) async {
          sent.add(request.url);
          return http.Response(
            jsonEncode({'message': 'Personnel projection is pending.'}),
            503,
          );
        }),
      )..accessToken = 'shared-jwt';
      addTearDown(client.close);

      await expectLater(
        StaffAssignmentApiDataSource(client).findMyBuildings(),
        throwsA(
          isA<ApiException>()
              .having((error) => error.statusCode, 'statusCode', 503)
              .having(
                (error) => error.message,
                'message',
                'Personnel projection is pending.',
              ),
        ),
      );
      expect(sent, [
        Uri.parse('${ApiConfig.baseUrl}/staff-building-assignments/me'),
      ]);
    },
  );
}
