package com.rahatrelay.fake;

import com.rahatrelay.service.SmsGateway;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Records SMS messages instead of sending them. */
public class FakeSmsGateway implements SmsGateway {
    public static final class Sms {
        public final String phone;
        public final String message;
        public Sms(String phone, String message) { this.phone = phone; this.message = message; }
    }

    private final List<Sms> messages = new ArrayList<>();
    private boolean failNext = false;

    @Override
    public synchronized void send(String phone, String message) {
        if (failNext) {
            failNext = false;
            throw new RuntimeException("Simulated SMS failure");
        }
        messages.add(new Sms(phone, message));
    }

    public synchronized List<Sms> messages() {
        return Collections.unmodifiableList(new ArrayList<>(messages));
    }

    public synchronized void failNext() { this.failNext = true; }
}
