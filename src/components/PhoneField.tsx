/** The optional phone number, at sign-up and on the account page. */
export function PhoneField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label htmlFor="phone" className="portal-label">
        Phone number (optional)
      </label>
      <input
        id="phone"
        type="tel"
        autoComplete="tel"
        aria-describedby="phone-use"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="portal-input"
        placeholder="(925) 555-0199"
      />
      <div id="phone-use" style={{ fontSize: 13, color: "var(--ink-3)", marginTop: 6 }}>
        Organizers may call you about your application.
      </div>
    </div>
  );
}
