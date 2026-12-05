// Every payment driver runs the same suite: the fake in memory, the real drivers against recorded
// HTTP answers and webhooks signed as each provider signs them.
import { runContract } from '@launchwrighthq/kernel/testing';
import { paymentContract } from '../../src/testing/index.mts';
import { appStoreDriver, appStoreKit, googlePlayDriver, googlePlayKit } from '../support/store-kits.mts';
import { fakeDriver, fakeKit, relayDriver, relayKit, stripeDriver, stripeKit, telegramDriver, telegramKit, whopDriver, whopKit } from '../support/kits.mts';

runContract(paymentContract(fakeKit), () => fakeDriver());
runContract(paymentContract(stripeKit), () => stripeDriver());
runContract(paymentContract(whopKit), () => whopDriver());
runContract(paymentContract(relayKit), () => relayDriver());
runContract(paymentContract(telegramKit), () => telegramDriver());
runContract(paymentContract(appStoreKit), () => appStoreDriver());
runContract(paymentContract(googlePlayKit), () => googlePlayDriver());
