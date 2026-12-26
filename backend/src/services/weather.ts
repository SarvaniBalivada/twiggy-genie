import axios from "axios";

export async function getWeather(city: string): Promise<{ temp: number; condition: string; description: string } | null> {
  try {
    const res = await axios.get(`https://wttr.in/${encodeURIComponent(city)}?format=j1`, { timeout: 5000 });
    const data = res.data;
    const current = data.current_condition?.[0];
    if (!current) return null;
    return {
      temp: parseInt(current.temp_C, 10),
      condition: current.weatherDesc?.[0]?.value || "Unknown",
      description: `Temperature: ${current.temp_C}°C, ${current.weatherDesc?.[0]?.value || ""}, humidity ${current.humidity}%`,
    };
  } catch {
    return null;
  }
}
