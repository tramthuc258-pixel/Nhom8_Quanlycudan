import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:homie/core/network/api_client.dart';
import 'package:homie/core/network/api_config.dart';
import 'package:homie/features/resident_services/models/service_booking_status.dart';
import 'package:homie/features/resident_services/services/service_api_data_source.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  test(
    'resident data source uses Gateway and preserves history and invoice links',
    () async {
      final sent = <http.Request>[];
      const booking = {
        'id': 'request',
        'code': 'DV-FIXTURE',
        'serviceId': 'service',
        'serviceName': 'Cleaning',
        'unitPrice': 50000.25,
        'apartmentId': 'apartment',
        'residentId': 'resident',
        'residentName': 'Fixture resident',
        'quantity': 2,
        'scheduledAt': '2026-11-20T03:00:00Z',
        'note': '',
        'status': 'completed',
        'createdAt': '2026-11-18T03:00:00Z',
        'updatedAt': '2026-11-18T04:00:00Z',
        'invoiceId': 'invoice',
        'invoiceCode': 'HD-FIXTURE',
        'history': [
          {
            'id': 'history',
            'status': 'completed',
            'note': 'Confirmed',
            'actorName': 'Fixture resident',
            'createdAt': '2026-11-18T04:00:00Z',
          },
        ],
      };
      final client = ApiClient(
        baseUrl: ApiConfig.baseUrl,

        client: MockClient((request) async {
          sent.add(request);
          return http.Response(
            jsonEncode(
              request.method == 'GET'
                  ? {
                      'items': [booking],
                    }
                  : booking,
            ),
            200,
          );
        }),
      )..accessToken = 'shared-jwt';
      addTearDown(client.close);
      final source = ServiceApiDataSource(client);
      final bookings = await source.getBookings();
      expect(bookings.single.invoiceId, 'invoice');
      expect(bookings.single.history.single.id, 'history');
      expect(bookings.single.unitPrice, 50000.25);
      await source.createBooking(
        serviceId: 'service',
        apartmentId: 'apartment',
        residentId: 'resident',
        residentName: 'Fixture resident',
        quantity: 2,
        scheduledAt: DateTime.utc(2026, 11, 20, 3),
        note: 'Fixture',
      );
      await source.assignBooking(
        bookingId: 'request',
        assigneeId: 'technician',
        assigneeName: 'Fixture technician',
      );
      await source.updateBookingStatus(
        bookingId: 'request',
        status: ServiceBookingStatus.waitingResident,
        note: 'Completed work',
      );
      await source.respondToResult(
        bookingId: 'request',
        confirmed: false,
        note: 'Additional work needed',
      );
      expect(
        sent.every(
          (request) =>
              request.url.toString().startsWith(
                '${ApiConfig.baseUrl}/resident-services/',
              ) &&
              request.headers['authorization'] == 'Bearer shared-jwt',
        ),
        isTrue,
      );
      expect(jsonDecode(sent[3].body)['status'], 'WAITING_RESIDENT');
      expect(jsonDecode(sent[4].body)['decision'], 'REOPEN');
      expect(jsonDecode(sent[1].body).containsKey('residentId'), isFalse);
    },
  );
}
