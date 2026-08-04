import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';

import { AcceptLanguageMiddleware } from './accept-language.middleware';
import { RequestIdMiddleware } from './request-id.middleware';

@Module({
  providers: [RequestIdMiddleware, AcceptLanguageMiddleware],
})
export class HttpModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware, AcceptLanguageMiddleware).forRoutes('*');
  }
}
