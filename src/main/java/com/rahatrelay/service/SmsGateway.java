package com.rahatrelay.service;

/** Abstraction over SMS sending (real or fake). */
public interface SmsGateway {
    void send(String phone, String message);
}
