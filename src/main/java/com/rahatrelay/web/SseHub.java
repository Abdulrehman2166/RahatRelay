package com.rahatrelay.web;

import com.sun.net.httpserver.HttpExchange;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/** Minimal Server-Sent Events hub for live UI updates. */
public class SseHub {
    private final List<OutputStream> clients = new CopyOnWriteArrayList<>();

    public void connect(HttpExchange ex) throws IOException {
        ex.getResponseHeaders().set("Content-Type", "text/event-stream");
        ex.getResponseHeaders().set("Cache-Control", "no-cache");
        ex.getResponseHeaders().set("Connection", "keep-alive");
        ex.sendResponseHeaders(200, 0);
        OutputStream os = ex.getResponseBody();
        clients.add(os);
        sendTo(os, "connected", "{\"ok\":true}");
    }

    public void broadcast(String event, String jsonData) {
        for (OutputStream os : clients) {
            try {
                sendTo(os, event, jsonData);
            } catch (IOException e) {
                clients.remove(os);
                try { os.close(); } catch (IOException ignored) {}
            }
        }
    }

    private void sendTo(OutputStream os, String event, String jsonData) throws IOException {
        String msg = "event: " + event + "\n" + "data: " + jsonData + "\n\n";
        os.write(msg.getBytes(StandardCharsets.UTF_8));
        os.flush();
    }

    public int clientCount() { return clients.size(); }
}
