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
        ex.getResponseHeaders().set("Content-Type", "text/event-stream; charset=utf-8");
        ex.getResponseHeaders().set("Cache-Control", "no-cache");
        ex.getResponseHeaders().set("Connection", "keep-alive");
        ex.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        ex.sendResponseHeaders(200, 0);
        OutputStream os = ex.getResponseBody();
        clients.add(os);
        try {
            sendTo(os, "connected", "{\"ok\":true}");
        } catch (IOException e) {
            removeClient(os);
            throw e;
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
