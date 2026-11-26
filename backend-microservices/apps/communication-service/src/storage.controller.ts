import { Body, Controller, Post, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard, type AuthenticatedRequest as StorageRequest } from '../../../libs/common/src/auth';
import { STORAGE_MAX_FILE_BYTES, StorageService, type StorageUploadFile } from './storage.service';

@Controller('storage')
@UseGuards(AuthGuard)
export class StorageController {
  constructor(private readonly storage: StorageService) {}

  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: STORAGE_MAX_FILE_BYTES, files: 1 } }))
  upload(
    @Req() request: StorageRequest,
    @UploadedFile() file: StorageUploadFile | undefined,
    @Body('category') category?: string,
  ) {
    return this.storage.upload(file, request.user.id, category);
  }
}
