import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:homie/core/network/api_client.dart';
import 'package:homie/core/network/api_config.dart';
import 'package:homie/features/housing/models/housing_application_status.dart';
import 'package:homie/features/housing/models/housing_inquiry.dart';
import 'package:homie/features/housing/models/housing_listing_status.dart';
import 'package:homie/features/housing/models/housing_transaction_type.dart';
import 'package:homie/features/housing/services/housing_api_data_source.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _listing = <String, Object?>{
  'id': 'listing',
  'apartmentId': 'apartment',
  'apartmentCode': 'A-101',
  'buildingName': 'Tower A',
  'title': 'Fixture apartment rental',
  'description': 'Fixture apartment listing content',
  'transactionType': 'rent',
  'price': 15000000.25,
  'deposit': 30000000.5,
  'availableFrom': '2026-12-01T00:00:00Z',
  'status': 'available',
  'createdAt': '2026-11-18T03:00:00Z',
  'submittedById': 'owner',
  'submittedByName': 'Fixture owner',
  'ownerSubmitted': true,
  'reviewedAt': '2026-11-18T04:00:00Z',
  'reviewedBy': 'Fixture manager',
  'reviewNote': 'Approved fixture',
  'imageUrls': ['https://homie-storage.test/listing.jpg'],
};

const _application = <String, Object?>{
  'id': 'application',
  'code': 'HS-FIXTURE',
  'listingId': 'listing',
  'apartmentId': 'apartment',
  'transactionType': 'rent',
  'applicantId': 'resident',
  'applicantFullName': 'Fixture resident',
  'applicantEmail': 'resident@example.test',
  'applicantPhone': '0901234567',
  'preferredStartDate': '2026-12-01T00:00:00Z',
  'preferredEndDate': '2027-11-30T00:00:00Z',
  'note': 'Fixture application',
  'status': 'completed',
  'submittedAt': '2026-11-18T03:00:00Z',
  'reviewedAt': '2026-11-18T04:00:00Z',
  'reviewedBy': 'Fixture manager',
  'reviewNote': 'Contract recorded',
  'contractNumber': 'HD-FIXTURE',
  'contractSignedAt': '2026-11-18T00:00:00Z',
  'effectiveDate': '2026-12-01T00:00:00Z',
};

const _inquiry = <String, Object?>{
  'id': 'inquiry',
  'code': 'LH-FIXTURE',
  'listingId': 'listing',
  'apartmentCode': 'A-101',
  'buildingName': 'Tower A',
  'listingTitle': 'Fixture apartment rental',
  'transactionType': 'rent',
  'fullName': 'Fixture guest',
  'phone': '0907654321',
  'email': 'guest@example.test',
  'message': 'Please contact me about this apartment.',
  'status': 'contacted',
  'staffNote': 'Fixture follow-up',
  'handledAt': '2026-11-18T04:00:00Z',
  'handledBy': 'Fixture manager',
  'createdAt': '2026-11-18T03:00:00Z',
};

void main() {
  test(
    'Housing Gateway preserves listings, applications and contract commands',
    () async {
      final sent = <http.Request>[];
      final client = ApiClient(
        baseUrl: ApiConfig.baseUrl,

        client: MockClient((request) async {
          sent.add(request);
          final item = request.url.path.contains('/applications')
              ? _application
              : request.url.path.contains('/inquiries')
              ? _inquiry
              : _listing;
          return http.Response(
            jsonEncode(
              request.method == 'GET'
                  ? {
                      'items': [item],
                    }
                  : item,
            ),
            200,
          );
        }),
      )..accessToken = 'shared-jwt';
      addTearDown(client.close);
      final source = HousingApiDataSource(client);
      expect(source.managesMemberships, isTrue);

      final listings = await source.getListings();
      expect(listings.single.apartmentCode, 'A-101');
      expect(listings.single.price, 15000000.25);
      expect(listings.single.deposit, 30000000.5);
      expect(listings.single.imageUrls, _listing['imageUrls']);
      final applications = await source.getApplications();
      expect(applications.single.status, HousingApplicationStatus.completed);
      expect(applications.single.contractNumber, 'HD-FIXTURE');
      expect(applications.single.contractSignedAt, DateTime.utc(2026, 11, 18));
      expect(applications.single.effectiveDate, DateTime.utc(2026, 12, 1));
      expect(applications.single.preferredEndDate, DateTime.utc(2027, 11, 30));

      await source.createListing(
        apartmentId: 'apartment',
        apartmentCode: 'A-101',
        buildingName: 'Tower A',
        title: 'Fixture apartment rental',
        description: 'Fixture apartment listing content',
        transactionType: HousingTransactionType.rent,
        price: 15000000.25,
        deposit: 30000000.5,
        availableFrom: DateTime.utc(2026, 12, 1),
        status: HousingListingStatus.pendingApproval,
        submittedById: 'ignored-client-owner',
        submittedByName: 'Ignored owner name',
        ownerSubmitted: true,
        imageUrls: const ['https://homie-storage.test/listing.jpg'],
      );
      final createdBody = jsonDecode(sent.last.body) as Map<String, dynamic>;
      expect(createdBody['transactionType'], 'RENT');
      expect(createdBody['deposit'], 30000000.5);
      expect(createdBody.containsKey('submittedById'), isFalse);
      await source.approveListing(
        listingId: 'listing',
        reviewedBy: 'ignored-client-reviewer',
      );
      expect(sent.last.url.path, '/api/housing/listings/listing/approve');
      await source.rejectListing(
        listingId: 'listing',
        reviewedBy: 'ignored-client-reviewer',
        reason: 'Fixture rejection',
      );
      expect(jsonDecode(sent.last.body), {'reason': 'Fixture rejection'});

      await source.submitApplication(
        listingId: 'listing',
        applicantId: 'ignored-client-applicant',
        applicantFullName: 'Ignored client name',
        applicantEmail: 'ignored@example.test',
        applicantPhone: '0901234567',
        preferredStartDate: DateTime.utc(2026, 12, 1),
        preferredEndDate: DateTime.utc(2027, 11, 30),
        note: 'Fixture application',
      );
      final applicationBody =
          jsonDecode(sent.last.body) as Map<String, dynamic>;
      expect(applicationBody['phone'], '0901234567');
      expect(applicationBody['preferredEndDate'], '2027-11-30T00:00:00.000Z');
      expect(applicationBody.containsKey('applicantId'), isFalse);
      final completed = await source.completeApplication(
        applicationId: 'application',
        completedBy: 'ignored-client-reviewer',
        contractNumber: 'HD-FIXTURE',
        contractSignedAt: DateTime.utc(2026, 11, 18),
        effectiveDate: DateTime.utc(2026, 12, 1),
        note: 'Contract recorded',
      );
      expect(completed.contractNumber, 'HD-FIXTURE');
      expect(jsonDecode(sent.last.body), {
        'contractNumber': 'HD-FIXTURE',
        'contractSignedAt': '2026-11-18T00:00:00.000Z',
        'effectiveDate': '2026-12-01T00:00:00.000Z',
        'note': 'Contract recorded',
      });
      await source.rejectApplication(
        applicationId: 'application',
        reviewedBy: 'ignored-client-reviewer',
        reason: 'Fixture rejection',
      );
      expect(
        sent.last.url.path,
        '/api/housing/applications/application/reject',
      );
      expect((await source.getInquiries()).single.handledBy, 'Fixture manager');
      final inquiry = await source.updateInquiry(
        inquiryId: 'inquiry',
        status: HousingInquiryStatus.contacted,
        staffNote: 'Fixture follow-up',
      );
      expect(inquiry.status, HousingInquiryStatus.contacted);
      expect(jsonDecode(sent.last.body), {
        'status': 'CONTACTED',
        'staffNote': 'Fixture follow-up',
      });
      expect(
        sent.every(
          (request) =>
              request.url.toString().startsWith(
                '${ApiConfig.baseUrl}/housing/',
              ) &&
              request.headers['authorization'] == 'Bearer shared-jwt',
        ),
        isTrue,
      );
    },
  );

  test(
    'public Housing listings and inquiries use Gateway without a login',
    () async {
      final sent = <http.Request>[];
      final client = ApiClient(
        baseUrl: ApiConfig.baseUrl,

        client: MockClient((request) async {
          sent.add(request);
          return http.Response(
            jsonEncode(
              request.method == 'GET'
                  ? {
                      'items': [_listing],
                    }
                  : _inquiry,
            ),
            200,
          );
        }),
      );
      addTearDown(client.close);
      final source = HousingApiDataSource(client);
      expect(
        (await source.getPublicListings()).single.transactionType,
        HousingTransactionType.rent,
      );
      final inquiry = await source.submitPublicInquiry(
        listingId: 'listing',
        fullName: 'Fixture guest',
        phone: '0907654321',
        email: '',
        message: '',
      );
      expect(inquiry.code, 'LH-FIXTURE');
      expect(jsonDecode(sent.last.body), {
        'listingId': 'listing',
        'fullName': 'Fixture guest',
        'phone': '0907654321',
      });
      expect(
        sent.every(
          (request) =>
              request.url.toString().startsWith(
                '${ApiConfig.baseUrl}/public/housing/',
              ) &&
              !request.headers.containsKey('authorization'),
        ),
        isTrue,
      );
      await client.get('/housing-archive');
      expect(sent.last.url.host, Uri.parse(ApiConfig.baseUrl).host);
      await client.get('/public/housing-archive');
      expect(sent.last.url.host, Uri.parse(ApiConfig.baseUrl).host);
    },
  );
}
