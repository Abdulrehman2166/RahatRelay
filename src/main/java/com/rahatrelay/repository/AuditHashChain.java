package com.rahatrelay.repository;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/** Canonical encoding shared by audit-chain writes, migration backfills, and verification. */
public final class AuditHashChain {
    public static final String GENESIS_HASH = "0".repeat(64);

    private AuditHashChain() {
    }

    public static String hash(String previousHash, String id, String at, String actor,
                              String action, String details) {
        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (DataOutputStream out = new DataOutputStream(bytes)) {
                writeField(out, previousHash);
                writeField(out, id);
                writeField(out, at);
                writeField(out, actor);
                writeField(out, action);
                writeField(out, details);
            }
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes.toByteArray()));
        } catch (IOException | NoSuchAlgorithmException e) {
            throw new IllegalStateException("Could not calculate audit record hash", e);
        }
    }

    private static void writeField(DataOutputStream out, String value) throws IOException {
        byte[] field = value.getBytes(StandardCharsets.UTF_8);
        out.writeInt(field.length);
        out.write(field);
    }
}
