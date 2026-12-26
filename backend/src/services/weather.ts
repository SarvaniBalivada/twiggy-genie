export async function getWeather(city: string): Promise<{ temp: number; condition: string; description: string } | null> {
  try {
    const res = await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=j1`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const data = await res.json();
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
