package com.rahatrelay.service;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Base64;

/**
 * Sends SMS through the Twilio REST API. It is selected only when the account SID, auth
 * token and sender number are all configured. When any key is missing the application keeps
 * working with the offline {@link com.rahatrelay.fake.FakeSmsGateway} instead, so no external
 * dependency is ever required to run the desk.
 */
public class TwilioSmsGateway implements SmsGateway {
    private static final int CONNECT_TIMEOUT_MS = 6_000;
    private static final int READ_TIMEOUT_MS = 8_000;

    private final String accountSid;
    private final String authToken;
    private final String from;

    public TwilioSmsGateway(String accountSid, String authToken, String from) {
        this.accountSid = accountSid;
        this.authToken = authToken;
        this.from = from;
    }

    /** Returns a live gateway when the Twilio environment variables are present, otherwise null. */
    public static TwilioSmsGateway fromEnv() {
        String sid = trim(System.getenv("TWILIO_ACCOUNT_SID"));
        String token = trim(System.getenv("TWILIO_AUTH_TOKEN"));
        String from = trim(System.getenv("TWILIO_FROM_NUMBER"));
        if (sid == null || token == null || from == null) return null;
        return new TwilioSmsGateway(sid, token, from);
    }

    @Override
    public void send(String phone, String message) {
        try {
            URI uri = URI.create("https://api.twilio.com/2010-04-01/Accounts/" + accountSid + "/Messages.json");
            HttpURLConnection conn = (HttpURLConnection) uri.toURL().openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            String auth = Base64.getEncoder()
                    .encodeToString((accountSid + ":" + authToken).getBytes(StandardCharsets.UTF_8));
            conn.setRequestProperty("Authorization", "Basic " + auth);
            String body = "To=" + enc(phone)
                    + "&From=" + enc(from)
                    + "&Body=" + enc(message);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body.getBytes(StandardCharsets.UTF_8));
            }
            int code = conn.getResponseCode();
            conn.disconnect();
            if (code < 200 || code >= 300) {
                throw new RuntimeException("Twilio returned HTTP " + code);
            }
        } catch (Exception e) {
            throw new RuntimeException("Could not send SMS via Twilio: " + e.getMessage(), e);
        }
    }

    private static String enc(String value) {
        return java.net.URLEncoder.encode(value == null ? "" : value, StandardCharsets.UTF_8);
    }

    private static String trim(String value) {
        return (value == null || value.isBlank()) ? null : value.trim();
    }
}
