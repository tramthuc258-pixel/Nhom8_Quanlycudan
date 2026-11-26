import { Body, Controller, Get, Post } from '@nestjs/common';
import { CreateHousingInquiryDto } from './dto/create-housing-inquiry.dto';
import { HousingService } from './housing.service';

@Controller('public/housing')
export class PublicHousingController {
  constructor(private readonly housingService: HousingService) {}

  @Get('listings')
  findListings(): Promise<object> {
    return this.housingService.findPublicListings();
  }

  @Post('inquiries')
  createInquiry(@Body() dto: CreateHousingInquiryDto): Promise<object> {
    return this.housingService.createPublicInquiry(dto);
  }
}
