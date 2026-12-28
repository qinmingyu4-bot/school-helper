"use strict";


function createWeather() {
  function looksLikeWeatherQuestion(message) {
    return /weather|temperature|forecast|rain|snow|\u5929\u6c14|\u6c14\u6e29|\u6e29\u5ea6|\u4e0b\u96e8|\u4e0b\u96ea|\u964d\u96e8|\u964d\u96ea/i.test(
      String(message || "")
    );
  }

  function inferWeatherLocation(message, user) {
    const text = `${message || ""} ${user?.profile?.school || ""}`.toLowerCase();
    const locations = [
      ["Toronto", ["toronto", "\u591a\u4f26\u591a", "university of toronto", "centennial", "seneca", "george brown", "york university", "toronto metropolitan"]],
      ["Vancouver", ["vancouver", "\u6e29\u54e5\u534e", "ubc", "university of british columbia"]],
      ["Montreal", ["montreal", "\u8499\u7279\u5229\u5c14", "mcgill", "concordia"]],
      ["Waterloo", ["waterloo", "\u6ed1\u94c1\u5362"]],
      ["Hamilton", ["hamilton", "mcmaster"]],
      ["London Ontario", ["western university", "london ontario"]],
      ["Kingston Ontario", ["queen's university", "queens university", "kingston"]],
      ["Ottawa", ["ottawa", "\u6e25\u592a\u534e", "carleton"]],
      ["Calgary", ["calgary", "\u5361\u5c14\u52a0\u91cc"]],
      ["Edmonton", ["edmonton", "\u57c3\u5fb7\u8499\u987f", "university of alberta"]],
      ["New York", ["new york", "nyu", "columbia university", "\u7ebd\u7ea6"]],
      ["Boston", ["boston", "harvard", "mit", "northeastern", "boston university", "\u6ce2\u58eb\u987f"]],
      ["Los Angeles", ["los angeles", "ucla", "usc", "\u6d1b\u6749\u77f6"]],
      ["San Francisco", ["san francisco", "stanford", "berkeley", "\u65e7\u91d1\u5c71"]],
      ["Seattle", ["seattle", "university of washington", "\u897f\u96c5\u56fe"]],
      ["Chicago", ["chicago", "uchicago", "northwestern", "\u829d\u52a0\u54e5"]]
    ];
    const match = locations.find(([, keys]) => keys.some((key) => text.includes(key)));
    return match ? match[0] : "";
  }

  function weatherCodeLabel(code) {
    const labels = {
      0: "Clear sky",
      1: "Mainly clear",
      2: "Partly cloudy",
      3: "Overcast",
      45: "Fog",
      48: "Depositing rime fog",
      51: "Light drizzle",
      53: "Moderate drizzle",
      55: "Dense drizzle",
      61: "Slight rain",
      63: "Moderate rain",
      65: "Heavy rain",
      71: "Slight snow",
      73: "Moderate snow",
      75: "Heavy snow",
      80: "Slight rain showers",
      81: "Moderate rain showers",
      82: "Violent rain showers",
      95: "Thunderstorm"
    };
    return labels[Number(code)] || `Weather code ${code}`;
  }

  async function fetchJsonWithTimeout(url, timeoutMs = 6500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`Weather API returned ${response.status}`);
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function getWeatherContextForQuestion(message, user) {
    if (!looksLikeWeatherQuestion(message)) return "";
    const location = inferWeatherLocation(message, user);
    if (!location) {
      return "Weather question detected, but no city was clear from the message or student profile. Ask the student for the city before answering.";
    }
    try {
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location)}&count=1&language=en&format=json`;
      const geo = await fetchJsonWithTimeout(geoUrl);
      const place = geo?.results?.[0];
      if (!place) return `Weather lookup could not find coordinates for ${location}.`;
      const forecastUrl =
        `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
        "&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m" +
        "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum" +
        "&forecast_days=1&timezone=auto";
      const forecast = await fetchJsonWithTimeout(forecastUrl);
      const current = forecast.current || {};
      const daily = forecast.daily || {};
      return [
        `Real-time weather lookup for ${place.name}${place.admin1 ? `, ${place.admin1}` : ""}${place.country ? `, ${place.country}` : ""}.`,
        `Current condition: ${weatherCodeLabel(current.weather_code)}.`,
        `Current temperature: ${current.temperature_2m}${forecast.current_units?.temperature_2m || "C"}.`,
        `Feels like: ${current.apparent_temperature}${forecast.current_units?.apparent_temperature || "C"}.`,
        `Wind speed: ${current.wind_speed_10m}${forecast.current_units?.wind_speed_10m || "km/h"}.`,
        `Today's high/low: ${daily.temperature_2m_max?.[0]}${forecast.daily_units?.temperature_2m_max || "C"} / ${daily.temperature_2m_min?.[0]}${forecast.daily_units?.temperature_2m_min || "C"}.`,
        `Today's precipitation: ${daily.precipitation_sum?.[0]}${forecast.daily_units?.precipitation_sum || "mm"}.`,
        `Weather data time: ${current.time || forecast.generationtime_ms || "unknown"}.`
      ].join("\n");
    } catch (error) {
      return `Weather lookup failed: ${error?.message || "unknown error"}. If web search is available, use it to answer the weather question instead of stopping. If no live lookup is available, tell the student the weather service is temporarily unavailable.`;
    }
  }

  return {
    getWeatherContextForQuestion
  };
}

module.exports = { createWeather };
