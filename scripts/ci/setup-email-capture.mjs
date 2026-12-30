/** Enable the non-sending OTP transport only inside the disposable API CI jobs. */
import {randomBytes} from 'node:crypto';
import {appendFileSync} from 'node:fs';
const jobs=new Set(['postal-street-integration','onboarding-integration','build-and-test','seed-importer']);
if(process.env.GITHUB_ACTIONS!=='true'||!jobs.has(process.env.GITHUB_JOB)||!process.env.GITHUB_ENV)throw new Error('Email capture setup requires a disposable API CI job.');
const key=randomBytes(32).toString('hex');
// GitHub consumes this command and masks the value in subsequent step output.
process.stdout.write(`::add-mask::${key}\n`);
appendFileSync(process.env.GITHUB_ENV,`Deployment__Environment=test\nTests__EnableEmailChecks=true\nTests__EmailCaptureKey=${key}\nEmail__PublicOrigin=http://localhost:3000\n`,{mode:0o600});
