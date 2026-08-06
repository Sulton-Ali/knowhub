import { Module } from '@nestjs/common';

import { SearchOutboxWriter } from './search-outbox.writer';

@Module({
  providers: [SearchOutboxWriter],
  exports: [SearchOutboxWriter],
})
export class SearchOutboxModule {}
