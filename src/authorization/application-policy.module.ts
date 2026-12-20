import { Module } from '@nestjs/common';
import { ApplicationPolicy } from './application-policy';

/**
 * ApplicationPolicy is instantiated per request with the authenticated actor
 * (`new ApplicationPolicy({ sub, role })`), so the provider exposes the class
 * constructor rather than an auto-instantiated instance.
 */
@Module({
  providers: [
    {
      provide: ApplicationPolicy,
      useFactory: () => ApplicationPolicy,
    },
  ],
  exports: [ApplicationPolicy],
})
export class ApplicationPolicyModule {}
