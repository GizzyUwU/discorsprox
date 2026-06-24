/* Credits to https://codeberg.org/key/corsproxy this is just converting to docker format so I can use internal url instead of external in discord file upload plugin for Equibop */
Bun.serve({
  port: process.env.PORT || 3000,

  async fetch(request: Request) {
    const url = new URL(request.url);

    if (url.pathname === "/healthcheck") return new Response("All is okay!", {
      status: 200,
      headers: {
        "Access-Control-Allow-Origin": request.headers.get("Origin") || "*",
        "Access-Control-Allow-Methods": "*",
        "Access-Control-Allow-Headers": request.headers.get("Access-Control-Request-Headers") || "*",
        "Access-Control-Max-Age": "86400",
      },
    })
    if (url.pathname === "/" && url.searchParams.has("url")) {
      return handleCorsProxy(request, url);
    }

    return handleVideoProxy(request, url);
  },
});

async function handleCorsProxy(request: Request, url: URL) {
  const origin = request.headers.get("Origin") || "*";

  if (request.method === "OPTIONS") {
    const reqHeaders = request.headers.get("Access-Control-Request-Headers");

    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "*",
        "Access-Control-Allow-Headers": reqHeaders || "*",
        "Access-Control-Max-Age": "86400",
      },
    });
  }

  const targetUrl = url.searchParams.get("url");

  if (!targetUrl) {
    return new Response('Missing "url" query parameter', {
      status: 400,
      headers: corsHeaders(origin),
    });
  }

  const headers = new Headers(request.headers);

  headers.delete("host");
  headers.delete("cf-connecting-ip");
  headers.delete("cf-ipcountry");
  headers.delete("cf-ray");
  headers.delete("cf-visitor");

  const targetRequest = new Request(targetUrl, {
    method: request.method,
    headers,
    body:
      request.method !== "GET" && request.method !== "HEAD"
        ? request.body
        : undefined,
    redirect: "follow",
    duplex: "half",
  } as RequestInit);

  try {
    const response = await fetch(targetRequest);

    const newHeaders = new Headers(response.headers);

    newHeaders.delete("access-control-allow-origin");
    newHeaders.delete("access-control-allow-headers");
    newHeaders.delete("access-control-allow-methods");
    newHeaders.delete("access-control-allow-credentials");

    applyCors(newHeaders, origin);

    return new Response(response.body, {
      status: response.status,
      headers: newHeaders,
    });
  } catch {
    return new Response("Proxy error", {
      status: 500,
      headers: corsHeaders(origin),
    });
  }
}

async function handleVideoProxy(request: Request, url: URL) {
  let targetUrl = decodeURIComponent(url.pathname.slice(1));
  const explicitType = url.searchParams.get("type");

  let mediaType: "gif" | "image" | "video" | undefined;
  let detectedContentType: string | undefined;

  if (
    explicitType === "gif" ||
    explicitType === "image" ||
    explicitType === "video"
  ) {
    mediaType = explicitType;
  } else if (/\.gif$/i.test(targetUrl)) {
    mediaType = "gif";
  } else if (/\.(mp4|webm|mov)$/i.test(targetUrl)) {
    mediaType = "video";
  } else if (/\.(jpg|jpeg|png|webp|bmp|svg|ico|tiff?)$/i.test(targetUrl)) {
    mediaType = "image";
  }

  if (targetUrl && !targetUrl.startsWith("http")) {
    if (
      targetUrl.match(
        /^[a-zA-Z0-9]+\.(mp4|webm|mov|gif|jpg|jpeg|png|webp|bmp)$/i,
      )
    ) {
      targetUrl = `https://files.catbox.moe/${targetUrl}`;

      if (!mediaType) {
        if (/\.gif$/i.test(targetUrl)) mediaType = "gif";
        else if (/\.(mp4|webm|mov)$/i.test(targetUrl))
          mediaType = "video";
        else mediaType = "image";
      }
    } else {
      return new Response(
        "Invalid URL. Usage: /https://example.com/video.mp4",
        { status: 400 },
      );
    }
  }

  if (!targetUrl) {
    return new Response(
      "Please provide a video URL in the path or use ?url= for the CORS proxy.",
      { status: 400 },
    );
  }

  if (url.searchParams.get("raw") === "true") {
    const mediaRequest = new Request(targetUrl, {
      method: request.method,
      headers: {
        ...Object.fromEntries(request.headers),
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
      },
      body:
        request.method !== "GET" && request.method !== "HEAD"
          ? request.body
          : undefined,
      duplex: "half",
    } as RequestInit);

    const response = await fetch(mediaRequest);

    const newHeaders = new Headers(response.headers);

    if (mediaType === "gif") {
      newHeaders.set("Content-Type", "image/gif");
    } else if (mediaType === "image") {
      newHeaders.set(
        "Content-Type",
        newHeaders.get("Content-Type") || "image/jpeg",
      );
    } else {
      newHeaders.set(
        "Content-Type",
        newHeaders.get("Content-Type") || "video/mp4",
      );
    }

    newHeaders.set("Cache-Control", "public, max-age=86400");

    return new Response(response.body, {
      status: response.status,
      headers: newHeaders,
    });
  }

  const userAgent = request.headers.get("User-Agent") || "";

  const isBot =
    /bot|discord|twitter|telegram|slack|vkShare|facebook/i.test(
      userAgent,
    );

  if (!isBot) {
    return Response.redirect(targetUrl, 302);
  }

  if (!mediaType) {
    try {
      const headResponse = await fetch(targetUrl, {
        method: "HEAD",
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
        },
      });

      const contentType =
        headResponse.headers.get("Content-Type") || "";

      detectedContentType = contentType;

      if (contentType.startsWith("image/gif")) {
        mediaType = "gif";
      } else if (contentType.startsWith("image/")) {
        mediaType = "image";
      } else if (contentType.startsWith("video/")) {
        mediaType = "video";
      } else {
        mediaType = "video";
      }
    } catch {
      mediaType = "video";
    }
  }

  const title =
    url.searchParams.get("title") ||
    targetUrl
      .split("/")
      .pop()
      ?.replace(/\.[^.]+$/, "")
      .replace(/[-_]/g, " ") ||
    (mediaType === "image" || mediaType === "gif"
      ? "Image Embed"
      : "Video Embed");

  const color =
    url.searchParams.get("color") || "#000000";

  const rawProxyUrl =
    `${url.origin}/${encodeURIComponent(targetUrl)}?raw=true`;

  let html: string;

  if (mediaType === "gif" || mediaType === "image") {
    const imageType =
      mediaType === "gif"
        ? "image/gif"
        : detectedContentType || "image/jpeg";

    html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="theme-color" content="${color}">
<meta property="og:title" content="${title}">
<meta property="og:type" content="website">
<meta property="og:url" content="${request.url}">
<meta property="og:image" content="${rawProxyUrl}">
<meta property="og:image:secure_url" content="${rawProxyUrl}">
<meta property="og:image:type" content="${imageType}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:image" content="${rawProxyUrl}">
<title>${title}</title>
</head>
<body>
<script>
window.location.replace("${targetUrl}");
</script>
</body>
</html>`;
  } else {
    html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="theme-color" content="${color}">
<meta property="og:title" content="${title}">
<meta property="og:type" content="video.other">
<meta property="og:url" content="${request.url}">
<meta property="og:video:url" content="${rawProxyUrl}">
<meta property="og:video:secure_url" content="${rawProxyUrl}">
<meta property="og:video:type" content="video/mp4">
<meta name="twitter:card" content="player">
<meta name="twitter:title" content="${title}">
<meta name="twitter:player" content="${rawProxyUrl}">
<meta name="twitter:player:stream" content="${rawProxyUrl}">
<meta name="twitter:player:stream:content_type" content="video/mp4">
<title>${title}</title>
</head>
<body>
<script>
window.location.replace("${targetUrl}");
</script>
</body>
</html>`;
  }

  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=UTF-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
}

function corsHeaders(origin: string) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "*",
    "Access-Control-Allow-Headers": "*",
  };
}

function applyCors(headers: Headers, origin: string) {
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Methods", "*");
  headers.set("Access-Control-Allow-Headers", "*");
}

console.log("Server running on http://localhost:3000");