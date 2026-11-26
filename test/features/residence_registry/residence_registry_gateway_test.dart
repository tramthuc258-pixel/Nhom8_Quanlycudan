import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:homie/core/network/api_client.dart';
import 'package:homie/core/network/api_config.dart';
import 'package:homie/features/apartments/models/apartment_model.dart';
import 'package:homie/features/apartments/models/apartment_status.dart';
import 'package:homie/features/apartments/services/apartment_api_data_source.dart';
import 'package:homie/features/residents/models/household_member.dart';
import 'package:homie/features/residents/models/membership_status.dart';
import 'package:homie/features/residents/models/membership_type.dart';
import 'package:homie/features/residents/models/residence_verification.dart';
import 'package:homie/features/residents/services/resident_api_data_source.dart';
import 'package:homie/features/staff_assignments/services/staff_assignment_api_data_source.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _apartmentId = '11111111-1111-4111-8111-111111111111';
const _ownerId = '22222222-2222-4222-8222-222222222222';
const _membershipId = '33333333-3333-4333-8333-333333333333';
const _householdId = '44444444-4444-4444-8444-444444444444';
const _verificationId = '55555555-5555-4555-8555-555555555555';
const _apartment = <String, Object?>{
  'id': _apartmentId,
  'code': 'A-0101',
  'buildingName': 'Fixture Tower A',
  'floor': 1,
  'area': 68.75,
  'bedrooms': 2,
  'status': 'vacant',
};
const _membership = <String, Object?>{
  'id': _membershipId,
  'apartmentId': _apartmentId,
  'residentId': _ownerId,
  'type': 'owner',
  'status': 'active',
  'isPrimary': true,
  'startDate': '2026-11-18T00:00:00.000Z',
  'endDate': null,
};
const _household = <String, Object?>{
  'id': _householdId,
  'apartmentId': _apartmentId,
  'createdById': _ownerId,
  'fullName': 'Fixture Household Member',
  'phone': '',
  'relationship': 'Con',
  'dateOfBirth': '2015-08-20T00:00:00.000Z',
  'startDate': '2026-11-18T00:00:00.000Z',
  'endDate': null,
  'status': 'active',
};
const _verification = <String, Object?>{
  'id': _verificationId,
  'userId': _ownerId,
  'apartmentId': _apartmentId,
  'type': 'owner',
  'status': 'pending',
  'startDate': '2026-11-18T00:00:00.000Z',
  'verificationBasis': null,
  'note': 'Fixture request',
  'reviewNote': null,
  'createdAt': '2026-11-18T03:04:05.123Z',
  'apartment': _apartment,
  'user': {
    'id': _ownerId,
    'fullName': 'Fixture Resident',
    'email': 'resident@example.test',
    'phone': '0901234567',
  },
};

http.Response _json(Object? body, [int status = 200]) =>
    http.Response(jsonEncode(body), status);

ApiClient _client(Future<http.Response> Function(http.Request) handle) =>
    ApiClient(baseUrl: ApiConfig.baseUrl, client: MockClient(handle))
      ..accessToken = 'shared-jwt';

void _expectGateway(Iterable<http.Request> requests, String token) {
  for (final request in requests) {
    expect(request.url.toString().startsWith('${ApiConfig.baseUrl}/'), isTrue);
    expect(request.headers['authorization'], 'Bearer $token');
  }
}

void main() {
  test(
    'Registry Gateway preserves apartment CRUD, statuses and building reads',
    () async {
      final sent = <http.Request>[];
      final client = _client((request) async {
        sent.add(request);
        if (request.method == 'DELETE') return http.Response('', 204);
        if (request.url.path.endsWith('/buildings')) {
          return _json({
            'items': [
              {
                'id': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                'code': 'A',
                'name': 'Fixture Tower A',
              },
            ],
          });
        }
        if (request.method == 'GET') {
          return _json({
            'items': [_apartment],
          });
        }
        final body = jsonDecode(request.body) as Map<String, dynamic>;
        return _json({..._apartment, ...body});
      });
      addTearDown(client.close);
      final source = ApartmentApiDataSource(client);

      final initial = (await source.getApartments()).single;
      expect(sent.last.url.path, '/api/apartments');
      expect(initial.area, 68.75);
      expect(initial.status, ApartmentStatus.vacant);
      final created = await source.createApartment(
        code: 'A-0101',
        buildingName: 'Fixture Tower A',
        floor: 1,
        area: 68.75,
        bedrooms: 2,
        status: ApartmentStatus.vacant,
      );
      expect(sent.last.method, 'POST');
      expect(jsonDecode(sent.last.body), {
        'code': 'A-0101',
        'buildingName': 'Fixture Tower A',
        'floor': 1,
        'area': 68.75,
        'bedrooms': 2,
        'status': 'VACANT',
      });
      expect(created.id, _apartmentId);
      final updated = await source.updateApartment(
        ApartmentModel.fromMap({
          ..._apartment,
          'floor': 2,
          'status': 'under_maintenance',
        }),
      );
      expect(sent.last.method, 'PATCH');
      expect(sent.last.url.path, '/api/apartments/$_apartmentId');
      expect(jsonDecode(sent.last.body), {
        'code': 'A-0101',
        'buildingName': 'Fixture Tower A',
        'floor': 2,
        'area': 68.75,
        'bedrooms': 2,
        'status': 'UNDER_MAINTENANCE',
      });
      expect(updated.floor, 2);
      expect(updated.status, ApartmentStatus.underMaintenance);
      for (final status in ApartmentStatus.values) {
        final result = await source.updateStatus(_apartmentId, status);
        expect(sent.last.method, 'PATCH');
        expect(sent.last.url.path, '/api/apartments/$_apartmentId/status');
        expect(jsonDecode(sent.last.body), {
          'status': switch (status) {
            ApartmentStatus.vacant => 'VACANT',
            ApartmentStatus.occupied => 'OCCUPIED',
            ApartmentStatus.underMaintenance => 'UNDER_MAINTENANCE',
          },
        });
        expect(result.status, status);
      }
      await source.deleteApartment(_apartmentId);
      expect(sent.last.method, 'DELETE');
      expect(sent.last.url.path, '/api/apartments/$_apartmentId');
      expect(sent.last.body, isEmpty);
      final buildings = await StaffAssignmentApiDataSource(client)
          .findBuildings();
      expect(sent.last.url.path, '/api/buildings');
      expect(buildings.single.code, 'A');
      expect(buildings.single.name, 'Fixture Tower A');
      _expectGateway(sent, 'shared-jwt');
    },
  );

  test(
    'Registry manager membership commands preserve identity, dates and history',
    () async {
      final sent = <http.Request>[];
      final client = _client((request) async {
        sent.add(request);
        if (request.url.path.endsWith('/residents')) {
          return _json({
            'items': [
              {
                'id': _ownerId,
                'fullName': 'Fixture Resident',
                'phone': '',
                'email': 'resident@example.test',
              },
            ],
          });
        }
        if (request.method == 'GET') {
          return _json({
            'items': [_membership],
          });
        }
        if (request.url.path.endsWith('/end')) {
          return _json({
            ..._membership,
            'status': 'ended',
            'endDate': '2026-12-31T00:00:00.000Z',
          });
        }
        final body = jsonDecode(request.body) as Map<String, dynamic>;
        return _json({
          ..._membership,
          'type': (body['type'] as String).toLowerCase(),
          'endDate': body['endDate'],
        });
      })..accessToken = 'manager-jwt';
      addTearDown(client.close);
      final source = ResidentApiDataSource(client);

      final resident = (await source.getResidents()).single;
      expect(resident.id, _ownerId);
      expect(resident.phone, isEmpty);
      final membership = (await source.getMemberships()).single;
      expect(membership.residentId, _ownerId);
      expect(membership.type, MembershipType.owner);
      expect(membership.isPrimary, isTrue);
      expect(membership.endDate, isNull);

      for (final type in MembershipType.values) {
        final result = await source.addMembership(
          residentId: type == MembershipType.owner ? _ownerId : null,
          apartmentId: _apartmentId,
          fullName: 'Fixture Resident',
          phone: '0901234567',
          email: 'resident@example.test',
          type: type,
          startDate: DateTime.utc(2026, 11, 18),
          endDate: type == MembershipType.tenant
              ? DateTime.utc(2027, 11, 18)
              : null,
        );
        expect(sent.last.method, 'POST');
        expect(sent.last.url.path, '/api/apartment-memberships');
        expect(jsonDecode(sent.last.body), {
          if (type == MembershipType.owner) 'residentId': _ownerId,
          'apartmentId': _apartmentId,
          'fullName': 'Fixture Resident',
          'phone': '0901234567',
          'email': 'resident@example.test',
          'type': type.name.toUpperCase(),
          'startDate': '2026-11-18T00:00:00.000Z',
          if (type == MembershipType.tenant)
            'endDate': '2027-11-18T00:00:00.000Z',
        });
        expect(result.type, type);
        expect(result.status, MembershipStatus.active);
        expect(
          result.endDate,
          type == MembershipType.tenant ? DateTime.utc(2027, 11, 18) : null,
        );
      }
      final ended = await source.endMembership(_membershipId);
      expect(sent.last.method, 'PATCH');
      expect(
        sent.last.url.path,
        '/api/apartment-memberships/$_membershipId/end',
      );
      expect(sent.last.body, isEmpty);
      expect(ended.id, _membershipId);
      expect(ended.status, MembershipStatus.ended);
      expect(ended.endDate, DateTime.utc(2026, 12, 31));
      _expectGateway(sent, 'manager-jwt');
    },
  );

  test(
    'Registry owner and tenant household commands keep creator server-derived',
    () async {
      final sent = <http.Request>[];
      final client = _client((request) async {
        sent.add(request);
        if (request.method == 'GET') {
          return _json({
            'items': [_household],
          });
        }
        return _json({
          ..._household,
          if (request.url.path.endsWith('/end')) 'status': 'ended',
          if (request.url.path.endsWith('/end'))
            'endDate': '2026-12-31T00:00:00.000Z',
        });
      });
      addTearDown(client.close);
      final source = ResidentApiDataSource(client);

      for (final actor in ['owner-jwt', 'tenant-jwt']) {
        client.accessToken = actor;
        final existing = (await source.getHouseholdMembers()).single;
        expect(existing.createdById, _ownerId);
        expect(existing.dateOfBirth, DateTime.utc(2015, 8, 20));
        expect(existing.relationship, 'Con');
        expect(existing.phone, isEmpty);
        final created = await source.addHouseholdMember(
          apartmentId: _apartmentId,
          fullName: 'Fixture Household Member',
          dateOfBirth: actor == 'owner-jwt'
              ? DateTime.utc(2015, 8, 20, 12)
              : null,
          phone: actor == 'owner-jwt' ? ' 0901234567 ' : '   ',
          relationship: 'Con',
          startDate: DateTime.utc(2026, 11, 18, 15),
        );
        expect(sent.last.method, 'POST');
        expect(sent.last.url.path, '/api/household-members');
        expect(jsonDecode(sent.last.body), {
          'apartmentId': _apartmentId,
          'fullName': 'Fixture Household Member',
          if (actor == 'owner-jwt') 'dateOfBirth': '2015-08-20',
          if (actor == 'owner-jwt') 'phone': '0901234567',
          'relationship': 'Con',
          'startDate': '2026-11-18',
        });
        expect(created.status, HouseholdMemberStatus.active);
        final ended = await source.endHouseholdMember(_householdId);
        expect(sent.last.method, 'PATCH');
        expect(sent.last.url.path, '/api/household-members/$_householdId/end');
        expect(sent.last.body, isEmpty);
        expect(ended.status, HouseholdMemberStatus.ended);
        expect(ended.endDate, DateTime.utc(2026, 12, 31));
        _expectGateway(sent.skip(sent.length - 3), actor);
      }
    },
  );

  test('Registry verification submissions and private owner/tenant responses remain compatible', () async {
    final sent = <http.Request>[];
    var state = 'notSubmitted';
    var type = MembershipType.owner;
    final client = _client((request) async {
      sent.add(request);
      if (request.url.path.endsWith('/apartments')) {
        return _json({
          'items': [_apartment],
        });
      }
      final requestData = {
        ..._verification,
        'type': type.name,
        'status': state,
        'privacy': {
          'hasVerifiedOwner': true,
          'hasActiveTenant': type == MembershipType.tenant,
        },
      };
      if (request.url.path.endsWith('/me')) {
        return _json({
          'state': state,
          if (state == 'approved')
            'membership': requestData
          else if (state != 'notSubmitted')
            'request': requestData,
        });
      }
      return _json({...requestData, 'status': 'pending'});
    })..accessToken = 'resident-jwt';
    addTearDown(client.close);
    final source = ResidentApiDataSource(client);

    expect(
      (await source.getResidenceVerificationApartments()).single.area,
      68.75,
    );
    expect(sent.last.url.path, '/api/residence-verification/apartments');
    for (final value in ['notSubmitted', 'pending', 'rejected', 'approved']) {
      state = value;
      final result = await source.getMyResidenceVerification();
      expect(result.state.name, value);
      expect(result.canSubmit, value == 'notSubmitted' || value == 'rejected');
      if (value == 'notSubmitted') expect(result.id, isNull);
    }
    for (final membershipType in MembershipType.values) {
      type = membershipType;
      state = 'approved';
      final private = await source.getMyResidenceVerification();
      expect(private.type, type);
      expect(private.hasVerifiedOwner, isTrue);
      expect(private.hasActiveTenant, type == MembershipType.tenant);
      expect(private.apartmentCode, 'A-0101');
      expect(private.buildingName, 'Fixture Tower A');
      expect(private.fullName, 'Fixture Resident');
      expect(private.email, 'resident@example.test');
      final submitted = await source.createResidenceVerification(
        apartmentId: _apartmentId,
        type: type,
        startDate: DateTime.utc(2026, 11, 18, 13),
        contactPhone: ' 0901234567 ',
        note: type == MembershipType.owner ? ' Fixture request ' : '   ',
      );
      expect(sent.last.method, 'POST');
      expect(sent.last.url.path, '/api/residence-verification/requests');
      expect(jsonDecode(sent.last.body), {
        'apartmentId': _apartmentId,
        'type': type.name.toUpperCase(),
        'startDate': '2026-11-18',
        'contactPhone': '0901234567',
        if (type == MembershipType.owner) 'note': 'Fixture request',
      });
      expect(submitted.state, ResidenceVerificationState.pending);
      expect(submitted.createdAt, DateTime.utc(2026, 11, 18, 3, 4, 5, 123));
    }
    _expectGateway(sent, 'resident-jwt');
  });

  test('Registry manager verification reviews preserve decisions and optional notes', () async {
    final sent = <http.Request>[];
    final client = _client((request) async {
      sent.add(request);
      if (request.method == 'GET') {
        return _json({
          'items': [_verification],
        });
      }
      return _json({
        ..._verification,
        'status': request.url.path.endsWith('/approve')
            ? 'approved'
            : 'rejected',
        ...jsonDecode(request.body) as Map<String, dynamic>,
      });
    })..accessToken = 'manager-jwt';
    addTearDown(client.close);
    final source = ResidentApiDataSource(client);

    final pending = (await source.getResidenceVerificationRequests()).single;
    expect(pending.id, _verificationId);
    expect(pending.state, ResidenceVerificationState.pending);
    final approved = await source.reviewResidenceVerification(
      requestId: _verificationId,
      approve: true,
      verificationBasis: ' Ownership papers ',
      reviewNote: ' Confirmed ',
    );
    expect(sent.last.method, 'PATCH');
    expect(
      sent.last.url.path,
      '/api/residence-verification/requests/$_verificationId/approve',
    );
    expect(jsonDecode(sent.last.body), {
      'verificationBasis': 'Ownership papers',
      'reviewNote': 'Confirmed',
    });
    expect(approved.state, ResidenceVerificationState.approved);
    expect(approved.verificationBasis, 'Ownership papers');
    expect(approved.reviewNote, 'Confirmed');
    final rejected = await source.reviewResidenceVerification(
      requestId: _verificationId,
      approve: false,
      verificationBasis: '   ',
      reviewNote: ' Incomplete papers ',
    );
    expect(
      sent.last.url.path,
      '/api/residence-verification/requests/$_verificationId/reject',
    );
    expect(jsonDecode(sent.last.body), {'reviewNote': 'Incomplete papers'});
    expect(rejected.state, ResidenceVerificationState.rejected);
    expect(rejected.canSubmit, isTrue);
    _expectGateway(sent, 'manager-jwt');
  });

  test('Registry routes all six prefix queries and preserves adjacent canonical paths', () async {
    final sent = <http.Request>[];
    final client = _client((request) async {
      sent.add(request);
      return _json({});
    });
    addTearDown(client.close);
    for (final prefix in [
      '/apartments',
      '/buildings',
      '/residents',
      '/apartment-memberships',
      '/household-members',
      '/residence-verification',
    ]) {
      await client.get('$prefix?scope=current%20building');
      expect(sent.last.url.path, '/api$prefix');
      expect(sent.last.url.queryParameters, {'scope': 'current building'});
      await client.get('$prefix-archive');
      expect(sent.last.url.toString(), '${ApiConfig.baseUrl}$prefix-archive');
    }
  });

  for (final status in [401, 403, 409, 503]) {
    test(
      'Registry $status propagates without retrying writes on another origin',
      () async {
        final sent = <http.Request>[];
        final client = _client((request) async {
          sent.add(request);
          return _json({'message': 'Registry fixture $status'}, status);
        });
        addTearDown(client.close);
        final source = ResidentApiDataSource(client);
        final error = throwsA(
          isA<StateError>().having(
            (error) => error.message,
            'message',
            'Registry fixture $status',
          ),
        );
        await expectLater(source.getMyResidenceVerification(), error);
        await expectLater(source.endMembership(_membershipId), error);
        await expectLater(
          ApartmentApiDataSource(client).deleteApartment(_apartmentId),
          error,
        );
        expect(sent.length, 3);
        _expectGateway(sent, 'shared-jwt');
      },
    );
  }
}
