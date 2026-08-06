import { mergeApplicationConfig, ApplicationConfig } from '@angular/core';
import { provideServerRendering, withRoutes } from '@angular/ssr';
import { appConfig } from './app.config';
import { serverRoutes } from './app.routes.server';
import { KNOWHUB_API_BASE_URL } from './auth/knowhub-api-url';
import { KNOWHUB_PUBLIC_ORIGIN } from './seo/public-origin';

const serverConfig: ApplicationConfig = {
  providers: [
    provideServerRendering(withRoutes(serverRoutes)),
    {
      provide: KNOWHUB_API_BASE_URL,
      useFactory: () => process.env['KNOWHUB_API_BASE_URL'] ?? 'http://localhost:3000',
    },
    {
      provide: KNOWHUB_PUBLIC_ORIGIN,
      useFactory: () => process.env['KNOWHUB_PUBLIC_ORIGIN'] ?? 'http://localhost:4200',
    },
  ],
};

export const config = mergeApplicationConfig(appConfig, serverConfig);
