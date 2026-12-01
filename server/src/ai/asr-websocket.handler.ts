import { Injectable, Logger, Inject } from "@nestjs/common";
import * as http from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { AsrService } from "./asr.service";
import { runWithLogContext } from "../common/logging/log-context";

@Injectable()
export class AsrWebSocketHandler {
  private readonly logger = new Logger(AsrWebSocketHandler.name);
  private wss?: WebSocketServer;

  @Inject(AsrService)
  private readonly asrService!: AsrService;

  attach(server: http.Server): void {
    this.wss = new WebSocketServer({ noServer: true });

    server.on("upgrade", (request, socket, head) => {
      const pathname = new URL(
        request.url ?? "",
        `http://${request.headers.host}`,
      ).pathname;

      if (!pathname.startsWith("/asr/stream/")) {
        return;
      }

      const sessionId = pathname.replace("/asr/stream/", "");
      if (!sessionId) {
        socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
        socket.destroy();
        return;
      }

      this.wss?.handleUpgrade(request, socket, head, (ws) => {
        this.wss?.emit("connection", ws, request, sessionId);
      });
    });

    this.wss.on(
      "connection",
      (socket: WebSocket, _req: http.IncomingMessage, sessionId: string) => {
        runWithLogContext(sessionId, () => {
          this.asrService.connectClient(sessionId, socket).catch((error) => {
            this.logger.error(`ASR connection failed: ${error.message}`);
            socket.close(4000, "connection failed");
          });
        });
      },
    );
  }
}
