/**
 * Whether a phone number has to be confirmed with a code sent by text.
 *
 * Off since December 2026. Twilio had too many requirements before it would deliver texts in
 * the US (its A2P registration), so a phone number is now optional and nobody confirms it.
 * If codes are picked up again, look at other services first: another may be a better choice.
 *
 * While this is off, no school's `require_phone_verification` setting has any effect, and
 * the phone routes refuse every request, so no text can be sent. To turn codes on again, the
 * public texts, the guides and the school setting in the organizer console have to come back
 * too. The tests of this code run with the switch on.
 */
export const PHONE_CODES_ON: boolean = false;
