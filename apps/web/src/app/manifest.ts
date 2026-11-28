import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Sensei Digital Cyber Cafe",
    short_name: "Sensei",
    description:
      "Point of sale, inventory, cyber services, M-Pesa payments and reporting for Sensei Digital Cyber Cafe, Nairobi.",
    start_url: "/dashboard",
    display: "standalone",
    orientation: "any",
    background_color: "#f8faf9",
    theme_color: "#1f6f63",
    lang: "en-KE",
    categories: ["business", "productivity", "finance"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "New sale", short_name: "POS", url: "/pos" },
      { name: "Jobs queue", short_name: "Jobs", url: "/jobs" },
      { name: "Reports", short_name: "Reports", url: "/reports" },
    ],
  };
}
