package com.rahatrelay.repository;

import com.rahatrelay.exception.StorageException;
import com.rahatrelay.model.OtpPurpose;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Optional;

public class SqliteOtpChallengeRepository {
    private final Database db;

    public SqliteOtpChallengeRepository(Database db) {
        this.db = db;
    }

    public void save(OtpChallenge challenge) {
        String sql = "INSERT INTO otp_challenges(id,phone,code_hash,purpose,created_at,expires_at,resend_after,attempts) " +
                "VALUES(?,?,?,?,?,?,?,?)";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, challenge.id());
            ps.setString(2, challenge.phone());
            ps.setString(3, challenge.codeHash());
            ps.setString(4, challenge.purpose().name());
            ps.setString(5, challenge.createdAt().toString());
            ps.setString(6, challenge.expiresAt().toString());
            ps.setString(7, challenge.resendAfter().toString());
            ps.setInt(8, challenge.attempts());
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new StorageException("Could not save OTP challenge", e);
        }
    }

    public Optional<OtpChallenge> latest(String phone, OtpPurpose purpose) {
        String sql = "SELECT * FROM otp_challenges WHERE phone=? AND purpose=? ORDER BY created_at DESC LIMIT 1";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, phone);
            ps.setString(2, purpose.name());
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? Optional.of(read(rs)) : Optional.empty();
            }
        } catch (SQLException e) {
            throw new StorageException("Could not read OTP challenge", e);
        }
    }

    public Optional<OtpChallenge> find(String id) {
        try (Connection c = db.connect();
             PreparedStatement ps = c.prepareStatement("SELECT * FROM otp_challenges WHERE id=?")) {
            ps.setString(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? Optional.of(read(rs)) : Optional.empty();
            }
        } catch (SQLException e) {
            throw new StorageException("Could not read OTP challenge", e);
        }
    }

    public boolean recordAttemptIfAvailable(String id, Instant now) {
        String sql = "UPDATE otp_challenges SET attempts=attempts+1 " +
                "WHERE id=? AND consumed_at IS NULL AND expires_at>? AND attempts<5";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, id);
            ps.setString(2, now.toString());
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new StorageException("Could not update OTP attempt", e);
        }
    }

    public boolean consumeIfAvailable(String id, Instant now) {
        String sql = "UPDATE otp_challenges SET consumed_at=? " +
                "WHERE id=? AND consumed_at IS NULL AND expires_at>? AND attempts<=5";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, now.toString());
            ps.setString(2, id);
            ps.setString(3, now.toString());
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new StorageException("Could not consume OTP challenge", e);
        }
    }

    private OtpChallenge read(ResultSet rs) throws SQLException {
        String consumedAt = rs.getString("consumed_at");
        return new OtpChallenge(
                rs.getString("id"),
                rs.getString("phone"),
                rs.getString("code_hash"),
                OtpPurpose.valueOf(rs.getString("purpose")),
                Instant.parse(rs.getString("created_at")),
                Instant.parse(rs.getString("expires_at")),
                Instant.parse(rs.getString("resend_after")),
                rs.getInt("attempts"),
                consumedAt == null ? null : Instant.parse(consumedAt)
        );
    }
}
