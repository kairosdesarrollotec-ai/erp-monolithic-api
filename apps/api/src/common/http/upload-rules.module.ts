import { Module } from '@nestjs/common';
import { UploadRulesController } from './upload-rules.controller';

@Module({
  controllers: [UploadRulesController],
})
export class UploadRulesModule {}
