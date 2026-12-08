package com.phone3dui.studio

import java.net.InetAddress
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

/**
 * Validated local bridge origin (`ws://host:port/` or `wss://host:port/`).
 * Derives both the `phone-pose` WebSocket URL (port N) and the raw `P3D1`
 * H.264 TCP socket address (port N + 1).
 */
data class BridgeEndpoint(
    val scheme: String,
    val host: String,
    val port: Int,
) {
    init {
        require(scheme == "ws" || scheme == "wss") { "Unsupported scheme: $scheme" }
        require(host.isNotBlank()) { "Host must not be blank" }
        require(port in 1..65534) { "Port must be in 1..65534 so raw frame port (port + 1) is valid: $port" }
    }

    val formattedHost: String
        get() = if (host.contains(':') && !host.startsWith('[')) "[$host]" else host

    val canonicalUrl: String
        get() = "$scheme://$formattedHost:$port/"

    val rawFrameHost: String
        get() = host.removePrefix("[").removeSuffix("]")

    val rawFramePort: Int
        get() = port + 1

    val poseWebSocketUrl: String
        get() = poseWebSocketUrl(deviceModel = P3D1Protocol.DEFAULT_DEVICE_MODEL)

    fun poseWebSocketUrl(
        deviceModel: String = P3D1Protocol.DEFAULT_DEVICE_MODEL,
        producerSessionId: String? = null,
        captureSource: String? = null,
    ): String {
        val params = buildList {
            add("role=phone-pose")
            add("deviceModel=${encodeQueryValue(deviceModel)}")
            if (!producerSessionId.isNullOrBlank()) {
                add("producerSessionId=${encodeQueryValue(producerSessionId)}")
            }
            if (!captureSource.isNullOrBlank()) {
                add("captureSource=${encodeQueryValue(captureSource)}")
            }
        }
        return "$scheme://$formattedHost:$port/?${params.joinToString("&")}"
    }

    override fun toString(): String = canonicalUrl

    companion object {
        const val DEFAULT_URL = "ws://127.0.0.1:4319/"
        val DEFAULT = BridgeEndpoint(scheme = "ws", host = "127.0.0.1", port = 4319)

        private val ALLOWED_LEGACY_ROLES = setOf(
            "phone",
            "phone-pose",
            "phone-spatial",
            "phone-webrtc",
        )

        fun parse(rawInput: String): BridgeEndpoint {
            val trimmed = rawInput.trim()
            require(trimmed.isNotEmpty() && trimmed.length <= 2048) {
                "Bridge address is empty or too long."
            }
            if (trimmed.startsWith("phone3dstudio://", ignoreCase = true)) {
                return parsePairingLink(trimmed)
            }
            val candidate = if (trimmed.contains("://")) trimmed else "ws://$trimmed"
            val uri = try {
                URI(candidate)
            } catch (error: Exception) {
                throw IllegalArgumentException("Invalid bridge address: $rawInput", error)
            }

            val scheme = uri.scheme?.lowercase()
                ?: throw IllegalArgumentException("Bridge address must use ws:// or wss://")
            require(scheme == "ws" || scheme == "wss") {
                "Bridge address must use ws:// or wss://"
            }
            require(uri.rawUserInfo == null && uri.rawFragment == null) {
                "Bridge address must not contain credentials or a fragment."
            }
            val rawPath = uri.rawPath ?: ""
            require(rawPath.isEmpty() || rawPath == "/") {
                "Bridge address must not include an extra path."
            }

            val rawHost = uri.host
                ?: throw IllegalArgumentException("Bridge address is missing a host.")
            require(isValidHost(rawHost)) { "Invalid bridge host: $rawHost" }

            val port = uri.port
            require(port in 1..65534) {
                "Bridge address must specify a port between 1 and 65534."
            }

            val rawQuery = uri.rawQuery
            if (!rawQuery.isNullOrEmpty()) {
                val queryItems = parseQuery(rawQuery)
                require(
                    queryItems.size == 1 &&
                        queryItems[0].first == "role" &&
                        queryItems[0].second in ALLOWED_LEGACY_ROLES,
                ) {
                    "Unsupported query parameters in bridge address."
                }
            }

            val normalizedHost = rawHost.removePrefix("[").removeSuffix("]").lowercase()
            return BridgeEndpoint(scheme = scheme, host = normalizedHost, port = port)
        }

        fun parsePairingLink(rawLink: String): BridgeEndpoint {
            val trimmed = rawLink.trim()
            val uri = try {
                URI(trimmed)
            } catch (error: Exception) {
                throw IllegalArgumentException("Invalid pairing link: $rawLink", error)
            }
            require(
                uri.scheme?.equals("phone3dstudio", ignoreCase = true) == true &&
                    uri.host?.equals("pair", ignoreCase = true) == true &&
                    uri.rawUserInfo == null &&
                    uri.port == -1 &&
                    uri.rawFragment == null &&
                    (uri.rawPath.isNullOrEmpty()),
            ) {
                "Not a Phone 3D Studio pairing link."
            }
            val queryItems = parseQuery(uri.rawQuery ?: "")
            val bridgeParam = queryItems.firstOrNull { it.first == "bridge" }?.second
                ?: throw IllegalArgumentException("Pairing link is missing the bridge parameter.")
            require(queryItems.size == 1) {
                "Pairing link contains unexpected query parameters."
            }
            return parse(bridgeParam)
        }

        fun parseOrNull(rawInput: String): BridgeEndpoint? = try {
            parse(rawInput)
        } catch (_: IllegalArgumentException) {
            null
        }

        private fun parseQuery(rawQuery: String): List<Pair<String, String>> {
            if (rawQuery.isEmpty()) return emptyList()
            return rawQuery.split('&').mapNotNull { part ->
                if (part.isEmpty()) return@mapNotNull null
                val eq = part.indexOf('=')
                if (eq < 0) {
                    decodeQueryValue(part) to ""
                } else {
                    decodeQueryValue(part.substring(0, eq)) to decodeQueryValue(part.substring(eq + 1))
                }
            }
        }

        private fun decodeQueryValue(value: String): String =
            URLDecoder.decode(value, StandardCharsets.UTF_8.name())

        private fun encodeQueryValue(value: String): String =
            URLEncoder.encode(value, StandardCharsets.UTF_8.name())

        private fun isValidHost(host: String): Boolean {
            if (host.startsWith('[') && host.endsWith(']')) {
                val ipv6 = host.substring(1, host.length - 1)
                if (ipv6.isEmpty() || !ipv6.contains(':')) return false
                return isValidIpLiteral(ipv6)
            }
            val name = host.removeSuffix(".")
            if (name.isEmpty() || name.toByteArray(StandardCharsets.UTF_8).size > 253) return false
            if (name.all { it.isDigit() || it == '.' }) {
                val octets = name.split('.')
                if (octets.size != 4) return false
                return octets.all { part ->
                    part.isNotEmpty() && part.length <= 3 && part.toIntOrNull()?.let { it in 0..255 } == true
                }
            }
            val labels = name.split('.')
            return labels.all { label ->
                label.isNotEmpty() &&
                    label.length <= 63 &&
                    label.first().isAsciiLetterOrDigit() &&
                    label.last().isAsciiLetterOrDigit() &&
                    label.all { it.isAsciiLetterOrDigit() || it == '-' }
            }
        }

        private fun isValidIpLiteral(literal: String): Boolean {
            if (literal.any { it.isWhitespace() }) return false
            return try {
                InetAddress.getByName("[$literal]") != null
            } catch (_: Exception) {
                false
            }
        }

        private fun Char.isAsciiLetterOrDigit(): Boolean =
            (this in 'a'..'z') || (this in 'A'..'Z') || (this in '0'..'9')
    }
}
