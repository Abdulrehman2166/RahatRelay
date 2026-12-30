package com.rahatrelay.web;

import com.sun.net.httpserver.HttpExchange;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/** Minimal Server-Sent Events hub for live UI updates. */
public class SseHub {
    private static final byte[] HEARTBEAT = ": ping\n\n".getBytes(StandardCharsets.UTF_8);

    private final List<OutputStream> clients = new CopyOnWriteArrayList<>();
    private final ScheduledExecutorService heartbeat = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "sse-heartbeat");
        t.setDaemon(true);
        return t;
    });
    private final AtomicBoolean heartbeatStarted = new AtomicBoolean(false);

    public void connect(HttpExchange ex) throws IOException {
        ex.getResponseHeaders().set("Content-Type", "text/event-stream; charset=utf-8");
        ex.getResponseHeaders().set("Cache-Control", "no-cache");
        ex.getResponseHeaders().set("Connection", "keep-alive");
        ex.getResponseHeaders().set("X-Accel-Buffering", "no");
        ex.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        ex.sendResponseHeaders(200, 0);
        OutputStream os = ex.getResponseBody();
        clients.add(os);
        startHeartbeat();
        try {
            sendTo(os, "connected", "{\"ok\":true}");
        } catch (IOException e) {
            removeClient(os);
            throw e;
        }
    }

    /** Keeps long-lived streams from being idle-closed by browsers/proxies. */
    private void startHeartbeat() {
        if (heartbeatStarted.compareAndSet(false, true)) {
            heartbeat.scheduleAtFixedRate(this::ping, 15, 15, TimeUnit.SECONDS);
        }
    }

    private void ping() {
        for (OutputStream os : clients) {
            try {
                synchronized (os) {
                    os.write(HEARTBEAT);
                    os.flush();
                }
            } catch (IOException e) {
                removeClient(os);
            }
        }
    }

    public void broadcast(String event, String jsonData) {
        for (OutputStream os : clients) {
            try {
                sendTo(os, event, jsonData);
            } catch (IOException e) {
                removeClient(os);
            }
        }
    }

    public void closeAll() {
        for (OutputStream os : clients) {
            removeClient(os);
        }
        heartbeat.shutdownNow();
    }

    private void removeClient(OutputStream os) {
        clients.remove(os);
        synchronized (os) {
            try { os.close(); } catch (IOException ignored) {}
        }
    }

    private void sendTo(OutputStream os, String event, String jsonData) throws IOException {
        byte[] bytes = ("event: " + event + "\n" + "data: " + jsonData + "\n\n").getBytes(StandardCharsets.UTF_8);
        synchronized (os) {
            os.write(bytes);
            os.flush();
        }
    }

    public int clientCount() { return clients.size(); }
}
