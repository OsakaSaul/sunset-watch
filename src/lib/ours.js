// Row 7768: which addresses are our own or test accounts. The same rule as public.is_our_address(email) in the databases
// of our other products; change all of them together. An outside person is never ours by a guess.
const OUR_DOMAIN = /@([a-z0-9-]+\.)*(mentionfox|foxapis|foxplug|getfoxchat|groupfinds|chatsrat|scriptsold|ritekit)\.com$/;
const TEST_DOMAIN = /@(resend\.dev|([a-z0-9-]+\.)*(invalid|internal|test)|example\.(com|org|net))$/;
const TEST_NAME = /(^|\+)(cctest|zztest)/;

// The owner's own mailbox, with every +name and dot form of it.
export function isOwner(email) {
  const [name, host] = String(email || '').toLowerCase().split('@');
  return (host === 'gmail.com' || host === 'googlemail.com') && name.split('+')[0].replaceAll('.', '') === 'osakasaul';
}

export function isOurs(email) {
  const e = String(email || '').toLowerCase();
  return OUR_DOMAIN.test(e) || TEST_DOMAIN.test(e) || TEST_NAME.test(e.split('@')[0]) || isOwner(e);
}
