package com.phone3dui.studio

import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets

/**
 * Unified pairing target accepting:
 * - L2 local bridge links (`phone3dstudio://pair?bridge=ws://...`, `ws://...`, `host:port`)
 * - L1 WebPlay room QR links (`https://phone3d.popcornnn.xyz/?pair=ABC234`)
 * - Bare 6-character room codes (`ABC-234` / `ABC234`)
 */
sealed class PairingTarget {
    abstract val canonicalInput: String
    abstract val summaryLabel: String

    data class LocalBridge(val endpoint: BridgeEndpoint) : PairingTarget() {
        override val canonicalInput: String get() = endpoint.canonicalUrl
        override val summaryLabel: String get() = endpoint.canonicalUrl
    }

    data class WebPlayRoom(
        val origin: String,
        val roomCode: String,
    ) : PairingTarget() {
        val formattedRoomCode: String
            get() = WebPlayRoomProtocol.formatRoomCode(roomCode)

        val signalingWsUrl: String
            get() {
                val base = URI(origin)
                val wsScheme = if (base.scheme.equals("https", ignoreCase = true)) "wss" else "ws"
                val portPart = if (base.port > 0) ":${base.port}" else ""
                val hostPart = base.rawAuthority?.let { authority ->
                    // rawAuthority already includes host[:port] without path/query
                    authority
                } ?: "${base.host}$portPart"
                return "$wsScheme://$hostPart/api/room/$roomCode?role=phone"
            }

        override val canonicalInput: String
            get() = "$origin/?pair=$roomCode"

        override val summaryLabel: String
            get() = "Room ${WebPlayRoomProtocol.formatRoomCode(roomCode)} · $origin"
    }

    companion object {
        const val DEFAULT_WEBPLAY_ORIGIN = "https://phone3d.popcornnn.xyz"

        fun parse(
            rawInput: String,
            defaultOrigin: String = DEFAULT_WEBPLAY_ORIGIN,
        ): PairingTarget {
            val trimmed = rawInput.trim()
            require(trimmed.isNotEmpty() && trimmed.length <= 2048) {
                "Pairing target is empty or too long."
            }

            if (trimmed.startsWith("phone3dstudio://", ignoreCase = true)) {
                return LocalBridge(BridgeEndpoint.parsePairingLink(trimmed))
            }

            if (
                trimmed.startsWith("https://", ignoreCase = true) ||
                trimmed.startsWith("http://", ignoreCase = true)
            ) {
                return parseWebPlayUrl(trimmed)
            }

            if (!trimmed.contains("://") && !trimmed.contains(':') && !trimmed.contains('.')) {
                val code = WebPlayRoomProtocol.normalizeRoomCode(trimmed)
                    ?: throw IllegalArgumentException(
                        "Invalid room code or bridge address. Example: ABC-234 or ws://192.168.1.10:4319/",
                    )
                val origin = normalizeOrigin(defaultOrigin)
                return WebPlayRoom(origin = origin, roomCode = code)
            }

            return LocalBridge(BridgeEndpoint.parse(trimmed))
        }

        fun parseOrNull(
            rawInput: String,
            defaultOrigin: String = DEFAULT_WEBPLAY_ORIGIN,
        ): PairingTarget? = try {
            parse(rawInput, defaultOrigin)
        } catch (_: IllegalArgumentException) {
            null
        }

        private fun parseWebPlayUrl(rawUrl: String): WebPlayRoom {
            val uri = try {
                URI(rawUrl)
            } catch (error: Exception) {
                throw IllegalArgumentException("Invalid WebPlay URL: $rawUrl", error)
            }
            val scheme = uri.scheme?.lowercase()
            require(scheme == "https" || scheme == "http") {
                "WebPlay URL must use http:// or https://"
            }
            require(uri.rawUserInfo == null) {
                "WebPlay URL must not contain credentials."
            }
            val host = uri.host
                ?: throw IllegalArgumentException("WebPlay URL is missing a host.")
            val authority = if (uri.port > 0) "$host:${uri.port}" else host
            val origin = "$scheme://$authority"

            val pairParam = parseQuery(uri.rawQuery ?: "").firstOrNull { it.first == "pair" }?.second
                ?: throw IllegalArgumentException("QR URL is missing a ?pair= room code.")
            val roomCode = WebPlayRoomProtocol.normalizeRoomCode(pairParam)
                ?: throw IllegalArgumentException("Invalid WebPlay room code in QR URL: $pairParam")
            return WebPlayRoom(origin = origin, roomCode = roomCode)
        }

        private fun normalizeOrigin(rawOrigin: String): String {
            val uri = URI(rawOrigin.trim())
            val scheme = uri.scheme?.lowercase()
                ?: throw IllegalArgumentException("Invalid default WebPlay origin: $rawOrigin")
            require(scheme == "https" || scheme == "http") {
                "WebPlay origin must use http:// or https://"
            }
            val host = uri.host
                ?: throw IllegalArgumentException("Missing host in default WebPlay origin: $rawOrigin")
            return if (uri.port > 0) "$scheme://$host:${uri.port}" else "$scheme://$host"
        }

        private fun parseQuery(rawQuery: String): List<Pair<String, String>> {
            if (rawQuery.isEmpty()) return emptyList()
            return rawQuery.split('&').mapNotNull { part ->
                if (part.isEmpty()) return@mapNotNull null
                val eq = part.indexOf('=')
                if (eq < 0) {
                    URLDecoder.decode(part, StandardCharsets.UTF_8.name()) to ""
                } else {
                    URLDecoder.decode(part.substring(0, eq), StandardCharsets.UTF_8.name()) to
                        URLDecoder.decode(part.substring(eq + 1), StandardCharsets.UTF_8.name())
                }
            }
        }
    }
}
