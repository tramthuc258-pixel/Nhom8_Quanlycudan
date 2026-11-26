import {randomUUID} from 'node:crypto';

/** Exercises existing features through the real Gateway using synthetic data. */
export async function runFeatureFlows({request,check,db,people,apartmentId,buildingId}) {
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const tomorrow=new Date(new Date(today+'T00:00:00Z').getTime()+86400000).toISOString().slice(0,10);
 const serviceId=randomUUID(),amenityId=randomUUID();
 await db.operations.query("INSERT INTO services(id,name,category,unit_label,unit_price,updated_at) VALUES($1,'Acceptance technical service','TECHNICAL','job',10000,now())",[serviceId]);
 await db.operations.query("INSERT INTO amenities(id,building_id,name,category,capacity,slot_duration_minutes,opening_hour,closing_hour,updated_at) VALUES($1,$2,'Acceptance room','COMMUNITY_ROOM',10,60,7,22,now())",[amenityId,buildingId]);

 // Neither future nor expired ACTIVE records may grant current residence.
 await db.residence.query('UPDATE apartment_memberships SET start_date=$2::date+1,end_date=NULL WHERE user_id=$1',[people.RESIDENT.id,today]);
 check((await request('apartments','RESIDENT')).items.length===0,'Future membership grants apartment access.');
 check((await request('residence-verification/me','RESIDENT')).state==='notSubmitted','Future membership incorrectly appears currently verified.');
 await request('security-incidents','RESIDENT','POST',{apartmentId,type:'NOISE',title:'Future access denied',description:'This synthetic future membership must not grant access.',occurredAt:new Date().toISOString()},403);
 await db.residence.query('UPDATE apartment_memberships SET start_date=$2::date-2,end_date=$2::date-1 WHERE user_id=$1',[people.RESIDENT.id,today]);
 check((await request('apartments','RESIDENT')).items.length===0,'Expired membership grants apartment access.');
 await db.residence.query('UPDATE apartment_memberships SET start_date=$2::date,end_date=$2::date WHERE user_id=$1',[people.RESIDENT.id,today]);

 const member=await request('household-members','RESIDENT','POST',{apartmentId,fullName:'Acceptance household child',relationship:'Con',startDate:today},201);
 check((await request('household-members','RESIDENT')).items.some(item=>item.id===member.id),'Household member missing.');
 await request('household-members/'+member.id+'/end','RESIDENT','PATCH');
 check((await db.residence.query('SELECT status FROM household_members WHERE id=$1',[member.id])).rows[0].status==='ENDED','Household end failed.');

 const stay=await request('temporary-stays','RESIDENT','POST',{apartmentId,guestFullName:'Acceptance guest',startDate:today,endDate:today,purpose:'Isolated test'},201);
 await request('temporary-stays/'+stay.id+'/review','RECEPTIONIST','PATCH',{approved:true});
 await request('temporary-stays/'+stay.id+'/check-in','SECURITY','PATCH');
 await request('temporary-stays/'+stay.id+'/check-out','SECURITY','PATCH');
 check((await db.operations.query('SELECT status FROM temporary_stays WHERE id=$1',[stay.id])).rows[0].status==='CHECKED_OUT','Guest checkout failed.');
 const arrivingGuest=await request('temporary-stays','RESIDENT','POST',{apartmentId,guestFullName:'Acceptance arriving guest',startDate:today,endDate:today,purpose:'Guard arrival list'},201);
 await request('temporary-stays/'+arrivingGuest.id+'/review','RECEPTIONIST','PATCH',{approved:true});
 const guardStays=(await request('temporary-stays','SECURITY')).items;
 check(guardStays.some(item=>item.id===arrivingGuest.id)&&!guardStays.some(item=>item.id===stay.id),'Guard arrival list must include approved arrivals and exclude checked-out guests.');

 const incident=await request('security-incidents','RESIDENT','POST',{apartmentId,type:'NOISE',title:'Acceptance security report',description:'Synthetic report for the isolated acceptance environment.',occurredAt:new Date().toISOString()},201);
 await request('security-incidents/'+incident.id+'/assign','MANAGEMENT','PATCH',{assigneeId:people.SECURITY.id});
 check((await db.operations.query('SELECT status FROM security_incidents WHERE id=$1',[incident.id])).rows[0].status==='REVIEWING','Security assignment did not start review.');
 await request('security-incidents/'+incident.id+'/status','SECURITY','PATCH',{status:'RESOLVED',resolutionNote:'Acceptance investigation completed.'});
 check((await db.operations.query('SELECT status FROM security_incidents WHERE id=$1',[incident.id])).rows[0].status==='RESOLVED','Security resolution failed.');

 const bookingBody={amenityId,apartmentId,startAt:tomorrow+'T09:00:00+07:00',attendeeCount:2};
 const booking=await request('amenities/bookings','RESIDENT','POST',bookingBody,201);
 await request('amenities/bookings','RESIDENT','POST',bookingBody,409);
 await request('amenities/bookings/'+booking.id+'/review','RECEPTIONIST','PATCH',{approved:true});
 await request('amenities/bookings/'+booking.id+'/check-in','RECEPTIONIST','PATCH',undefined,409);
 // Advance this synthetic booking to its arrival window without waiting a day.
 await db.operations.query("UPDATE amenity_bookings SET start_at=now()-interval '5 minutes',end_at=now()+interval '55 minutes' WHERE id=$1",[booking.id]);
 await request('amenities/bookings/'+booking.id+'/check-in','RECEPTIONIST','PATCH');
 await request('amenities/bookings/'+booking.id+'/complete','RECEPTIONIST','PATCH');
 check((await db.operations.query('SELECT status FROM amenity_bookings WHERE id=$1',[booking.id])).rows[0].status==='COMPLETED','Amenity completion failed.');

 const service=await request('resident-services/requests','RESIDENT','POST',{serviceId,apartmentId,quantity:1,scheduledAt:tomorrow+'T10:00:00+07:00'},201);
 await request('resident-services/requests/'+service.id+'/assign','MANAGEMENT','PATCH',{assigneeId:people.TECHNICIAN.id});
 await request('resident-services/requests/'+service.id+'/status','TECHNICIAN','PATCH',{status:'IN_PROGRESS'});
 await request('resident-services/requests/'+service.id+'/status','TECHNICIAN','PATCH',{status:'WAITING_RESIDENT',note:'Acceptance service completed.'});
 await request('resident-services/requests/'+service.id+'/resident-response','RESIDENT','PATCH',{decision:'CONFIRM'});
 const invoiceBody={apartmentId,payerResidentId:people.RESIDENT.id,billingMonth:'2030-02-01',dueDate:'2030-02-25',publish:true,items:[],serviceRequestIds:[service.id]};
 const serviceInvoice=await request('invoices','ACCOUNTANT','POST',invoiceBody,201);
 await request('invoices','ACCOUNTANT','POST',{...invoiceBody,billingMonth:'2030-03-01'},409);
 check((await db.billing.query('SELECT count(*)::int n FROM invoice_items WHERE invoice_id=$1 AND active_service_request_id=$2',[serviceInvoice.id,service.id])).rows[0].n===1,'Service billing claim missing.');

 const announcement=await request('announcements','MANAGEMENT','POST',{buildingId,title:'Acceptance scoped announcement',content:'Synthetic announcement for the isolated acceptance environment.',category:'GENERAL',priority:'NORMAL',audience:'RESIDENTS',publishedAt:new Date(Date.now()-1000).toISOString(),isPinned:false,isPublished:true},201);
 check((await request('announcements','RESIDENT')).items.some(item=>item.id===announcement.id),'Resident cannot see scoped announcement.');
 await request('announcements/'+announcement.id+'/read','RESIDENT','PATCH');
 await request('announcements/read-all','RESIDENT','PATCH',{announcementIds:[announcement.id]});
 check((await db.communication.query('SELECT count(*)::int n FROM announcement_read_receipts WHERE announcement_id=$1 AND user_id=$2',[announcement.id,people.RESIDENT.id])).rows[0].n===1,'Announcement receipt duplicated.');

 const vacantId=randomUUID();
 await db.residence.query("INSERT INTO apartments(id,building_id,code,floor,area,bedrooms,status,updated_at) VALUES($1,$2,'TEST-102',1,65,2,'VACANT',now())",[vacantId,buildingId]);
 const listing=await request('housing/listings','MANAGEMENT','POST',{apartmentId:vacantId,title:'Acceptance managed apartment',description:'Synthetic listing in the isolated acceptance environment.',transactionType:'RENT',price:1000000,deposit:1000000,availableFrom:today},201);
 if(!(await request('public/housing/listings')).items.some(item=>item.id===listing.id))await request('housing/listings/'+listing.id+'/approve','MANAGEMENT','PATCH');
 const inquiry=await request('public/housing/inquiries',null,'POST',{listingId:listing.id,fullName:'Acceptance visitor',phone:'0900000000',message:'Synthetic inquiry, do not contact.'},201);
 await request('housing/inquiries/'+inquiry.id,'MANAGEMENT','PATCH',{status:'CONTACTED',staffNote:'Isolated acceptance, no external contact.'});
 const application=await request('housing/applications','RESIDENT','POST',{listingId:listing.id,phone:'0900000000',preferredStartDate:today,preferredEndDate:'2031-01-01'},201);
 await request('housing/applications/'+application.id+'/complete','MANAGEMENT','PATCH',{contractNumber:'ACCEPTANCE-'+randomUUID().slice(0,8),contractSignedAt:today,effectiveDate:today});
 check((await request('apartments','RESIDENT')).items.some(item=>item.id===vacantId),'Completed housing application did not grant current residence.');
 check((await db.residence.query('SELECT count(*)::int n FROM housing_contracts WHERE application_id=$1',[application.id])).rows[0].n===1,'Housing contract missing.');
 return {household:true,temporaryStay:true,security:true,amenity:true,residentService:true,serviceBilling:true,announcement:true,publicInquiry:true,housingContract:true};
}
