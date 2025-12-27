
import { GoogleGenAI, Modality, Type, LiveServerMessage } from "@google/genai";
import { createPcmBlob } from "../utils/audioUtils";
import { MeetingSummary, SummaryStyle } from "../types";

export class GeminiService {
  private ai: any;

  constructor() {
    this.ai = new GoogleGenAI({ apiKey: process.env.API_KEY || '' });
  }

  async connectLive(callbacks: {
    onTranscription: (text: string, isFinal: boolean) => void;
    onError: (error: any) => void;
  }) {
    let currentTranscription = '';
    
    const sessionPromise = this.ai.live.connect({
      model: 'gemini-2.5-flash-native-audio-preview-09-2025',
      callbacks: {
        onopen: () => {
          console.log("Live connection opened");
        },
        onmessage: async (message: LiveServerMessage) => {
          if (message.serverContent?.inputTranscription) {
            const text = message.serverContent.inputTranscription.text;
            currentTranscription += text;
            callbacks.onTranscription(text, false);
          }
          
          if (message.serverContent?.turnComplete) {
            callbacks.onTranscription(currentTranscription, true);
            currentTranscription = '';
          }
        },
        onerror: (e: any) => {
          console.error("Gemini Live Error:", e);
          callbacks.onError(e);
        },
        onclose: () => {
          console.log("Live connection closed");
        }
      },
      config: {
        responseModalities: [Modality.AUDIO],
        inputAudioTranscription: {},
        systemInstruction: "You are a professional Myanmar meeting assistant. Transcribe the spoken Myanmar language accurately into written Myanmar text. Focus on capturing keywords and professional tone."
      }
    });

    return sessionPromise;
  }

  async generateSummary(transcript: string, style: SummaryStyle = 'standard'): Promise<MeetingSummary> {
    const styleInstruction = style === 'detailed' 
      ? "Provide a very thorough and comprehensive breakdown." 
      : "Provide a concise and high-level summary.";

    const prompt = `
      Please analyze the following meeting transcript in Myanmar language.
      Style: ${styleInstruction}
      
      Requirements:
      1. Provide a title, summary, key points, and action items.
      2. Provide 3-5 innovative recommendations/ideas.
      3. Extract 5-7 relevant tags/keywords (Myanmar).
      4. Analyze the meeting sentiment/tone (e.g., Positive, Productive, Tense) and describe it in Myanmar.
      
      Output must be strictly valid JSON in Myanmar language.
      
      Transcript:
      ${transcript}
    `;

    const response = await this.ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            summary: { type: Type.STRING },
            keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
            actionItems: { type: Type.ARRAY, items: { type: Type.STRING } },
            recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
            tags: { type: Type.ARRAY, items: { type: Type.STRING } },
            sentiment: { type: Type.STRING }
          },
          required: ["title", "summary", "keyPoints", "actionItems", "recommendations", "tags", "sentiment"]
        }
      }
    });

    try {
      return JSON.parse(response.text);
    } catch (e) {
      console.error("Failed to parse summary JSON:", e);
      throw new Error("Summary generation failed");
    }
  }
}
