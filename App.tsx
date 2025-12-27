
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { GeminiService } from './services/geminiService';
import { MeetingStatus, TranscriptionChunk, MeetingSummary, SummaryStyle } from './types';
import { createPcmBlob } from './utils/audioUtils';

// Helper to access html2pdf from window
declare var html2pdf: any;

const PROCESSING_MESSAGES = [
  "ဆွေးနွေးချက်များကို လေ့လာနေပါသည်...",
  "အဓိက အချက်အလက်များကို ထုတ်ယူနေပါသည်...",
  "ရှေ့ဆက်လုပ်ငန်းစဉ်များကို စဉ်းစားနေပါသည်...",
  "AI မှ အကြံပြုချက်များ ပြင်ဆင်နေပါသည်...",
  "အစီရင်ခံစာ အနှစ်ချုပ်ကို အချောသတ်နေပါသည်..."
];

const App: React.FC = () => {
  const [status, setStatus] = useState<MeetingStatus>(MeetingStatus.IDLE);
  const [chunks, setChunks] = useState<TranscriptionChunk[]>([]);
  const [summary, setSummary] = useState<MeetingSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [summaryStyle, setSummaryStyle] = useState<SummaryStyle>('standard');
  
  // Note-taking state
  const [personalNotes, setPersonalNotes] = useState("");
  
  // Feedback state
  const [feedback, setFeedback] = useState<'up' | 'down' | null>(null);
  
  // Progress states
  const [processingProgress, setProcessingProgress] = useState(0);
  const [processingMsgIdx, setProcessingMsgIdx] = useState(0);
  
  const geminiRef = useRef<GeminiService | null>(null);
  const sessionRef = useRef<any>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const transcriptRef = useRef<string>("");
  const reportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    geminiRef.current = new GeminiService();
  }, []);

  // Handle processing animation logic
  useEffect(() => {
    let interval: any;
    let msgInterval: any;
    
    if (status === MeetingStatus.PROCESSING) {
      setProcessingProgress(0);
      setProcessingMsgIdx(0);
      
      interval = setInterval(() => {
        setProcessingProgress(prev => {
          if (prev >= 95) return 95;
          return prev + (Math.random() * 5);
        });
      }, 800);

      msgInterval = setInterval(() => {
        setProcessingMsgIdx(prev => (prev + 1) % PROCESSING_MESSAGES.length);
      }, 2500);
    } else {
      setProcessingProgress(0);
    }

    return () => {
      clearInterval(interval);
      clearInterval(msgInterval);
    };
  }, [status]);

  const startMeeting = async () => {
    setError(null);
    setChunks([]);
    setSummary(null);
    setFeedback(null);
    setPersonalNotes("");
    transcriptRef.current = "";

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      audioContextRef.current = audioContext;

      const sessionPromise = await geminiRef.current?.connectLive({
        onTranscription: (text, isFinal) => {
          if (isFinal) {
            const newChunk: TranscriptionChunk = {
              text,
              speaker: "အဖွဲ့ဝင်",
              timestamp: new Date()
            };
            setChunks(prev => [...prev, newChunk]);
            transcriptRef.current += text + " ";
          }
        },
        onError: (err) => {
          setError("ဆက်သွယ်မှု အမှားအယွင်း ရှိနေပါသည်။");
          stopMeeting();
        }
      });
      
      sessionRef.current = sessionPromise;

      const source = audioContext.createMediaStreamSource(stream);
      const scriptProcessor = audioContext.createScriptProcessor(4096, 1, 1);
      scriptProcessorRef.current = scriptProcessor;

      scriptProcessor.onaudioprocess = (e) => {
        const inputData = e.inputBuffer.getChannelData(0);
        const pcmBlob = createPcmBlob(inputData);
        
        if (sessionRef.current) {
          sessionRef.current.sendRealtimeInput({ media: pcmBlob });
        }
      };

      source.connect(scriptProcessor);
      scriptProcessor.connect(audioContext.destination);
      
      setStatus(MeetingStatus.RECORDING);
    } catch (err) {
      console.error(err);
      setError("မိုက်ခရိုဖုန်း အသုံးပြုခွင့် မရရှိပါ။");
    }
  };

  const stopMeeting = async () => {
    if (scriptProcessorRef.current) scriptProcessorRef.current.disconnect();
    if (streamRef.current) streamRef.current.getTracks().forEach(t => t.stop());
    if (audioContextRef.current) audioContextRef.current.close();
    
    setStatus(MeetingStatus.PROCESSING);

    try {
      if (transcriptRef.current.trim().length > 0) {
        const result = await geminiRef.current?.generateSummary(transcriptRef.current, summaryStyle);
        if (result) {
          setProcessingProgress(100);
          setTimeout(() => {
            setSummary(result);
            setStatus(MeetingStatus.FINISHED);
          }, 500);
        } else {
          setStatus(MeetingStatus.IDLE);
        }
      } else {
        setStatus(MeetingStatus.IDLE);
        setError("ဆွေးနွေးချက် မရှိသေးပါ။");
      }
    } catch (err) {
      setError("အကျဉ်းချုပ် ထုတ်ယူရာတွင် အမှားအယွင်း ရှိနေပါသည်။");
      setStatus(MeetingStatus.FINISHED);
    }
  };

  const downloadPdf = async () => {
    if (!reportRef.current) return;
    setIsExporting(true);
    
    const element = reportRef.current;
    const opt = {
      margin: 10,
      filename: `Meeting_Report_${new Date().toISOString().split('T')[0]}.pdf`,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
    };

    try {
      await html2pdf().set(opt).from(element).save();
    } catch (err) {
      console.error("PDF Export Error:", err);
      setError("PDF ထုတ်ယူရာတွင် အမှားအယွင်း ရှိပါသည်။");
    } finally {
      setIsExporting(false);
    }
  };

  const handleFeedback = (type: 'up' | 'down') => {
    setFeedback(type);
  };

  return (
    <div className="min-h-screen flex flex-col myanmar-font bg-slate-50">
      {/* Hidden Report for PDF Generation */}
      <div style={{ position: 'absolute', left: '-9999px', top: 0 }}>
        <div ref={reportRef} className="p-10 bg-white text-slate-900 w-[210mm]">
          <div className="border-b-4 border-indigo-600 pb-6 mb-8 flex justify-between items-end">
            <div>
              <h1 className="text-3xl font-bold text-slate-800 mb-1">အစည်းအဝေး အစီရင်ခံစာ</h1>
              <p className="text-slate-500">Myanmar AI Meeting Assistant Report</p>
            </div>
            <div className="text-right">
              <p className="font-semibold text-slate-700">ရက်စွဲ: {new Date().toLocaleDateString('my-MM')}</p>
              <p className="text-xs text-slate-400">ထုတ်ယူသည့်အချိန်: {new Date().toLocaleTimeString('my-MM')}</p>
            </div>
          </div>

          {summary && (
            <div className="space-y-8">
              <section className="flex gap-4 items-center">
                 <div className="px-3 py-1 bg-indigo-100 text-indigo-700 rounded-full text-xs font-bold">
                    လေယူလေသိမ်း: {summary.sentiment}
                 </div>
                 <div className="flex gap-2">
                   {summary.tags.map((t, i) => (
                     <span key={i} className="text-[10px] text-slate-400">#{t}</span>
                   ))}
                 </div>
              </section>

              <section>
                <h2 className="text-xl font-bold text-indigo-700 border-b border-indigo-100 pb-2 mb-4">၁။ အနှစ်ချုပ်</h2>
                <div className="bg-slate-50 p-6 rounded-xl border border-slate-100">
                   <h3 className="text-lg font-bold mb-2">{summary.title}</h3>
                   <p className="text-slate-700 leading-relaxed">{summary.summary}</p>
                </div>
              </section>

              {personalNotes && (
                <section>
                  <h2 className="text-xl font-bold text-indigo-700 border-b border-indigo-100 pb-2 mb-4">၂။ ကိုယ်ပိုင် မှတ်စုများ</h2>
                  <div className="p-4 bg-slate-50 rounded-lg border border-slate-100 whitespace-pre-wrap text-slate-700 text-sm italic">
                    {personalNotes}
                  </div>
                </section>
              )}

              <section>
                <h2 className="text-xl font-bold text-indigo-700 border-b border-indigo-100 pb-2 mb-4">အဓိက ဆွေးနွေးချက်များ</h2>
                <ul className="list-disc list-inside space-y-2 text-slate-700 ml-4">
                  {summary.keyPoints.map((point, i) => <li key={i}>{point}</li>)}
                </ul>
              </section>

              <section>
                <h2 className="text-xl font-bold text-green-700 border-b border-green-100 pb-2 mb-4">ရှေ့ဆက်လုပ်ငန်းစဉ်များ</h2>
                <ul className="space-y-3">
                  {summary.actionItems.map((item, i) => (
                    <li key={i} className="p-3 bg-green-50 rounded-lg border border-green-100 text-slate-700">
                       <span className="font-bold mr-2">{i+1}.</span> {item}
                    </li>
                  ))}
                </ul>
              </section>

              <section>
                <h2 className="text-xl font-bold text-amber-700 border-b border-amber-100 pb-2 mb-4">AI အကြံပြုချက်များ</h2>
                <div className="space-y-3">
                  {summary.recommendations.map((item, i) => (
                    <div key={i} className="p-4 bg-amber-50 rounded-xl border border-amber-100 italic">
                      " {item} "
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}
        </div>
      </div>

      {/* Main UI Header */}
      <header className="bg-white border-b border-slate-200 px-6 py-4 sticky top-0 z-10 shadow-sm">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-indigo-600 rounded-lg flex items-center justify-center text-white">
              <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
              </svg>
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-800">Myanmar AI Assistant</h1>
              <p className="text-[10px] text-slate-400 font-medium">REAL-TIME INTELLIGENCE</p>
            </div>
          </div>
          <div className="flex gap-3">
            {status === MeetingStatus.IDLE && (
              <div className="flex p-1 bg-slate-100 rounded-full border border-slate-200">
                <button 
                  onClick={() => setSummaryStyle('standard')}
                  className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all ${summaryStyle === 'standard' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-400'}`}
                >
                  Standard
                </button>
                <button 
                  onClick={() => setSummaryStyle('detailed')}
                  className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all ${summaryStyle === 'detailed' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-400'}`}
                >
                  Detailed
                </button>
              </div>
            )}
            
            {status === MeetingStatus.RECORDING ? (
              <button 
                onClick={stopMeeting}
                className="bg-red-500 hover:bg-red-600 text-white px-6 py-2 rounded-full font-medium transition-colors flex items-center gap-2 shadow-lg shadow-red-100"
              >
                <div className="w-2 h-2 bg-white rounded-full animate-pulse"></div>
                အစည်းအဝေး ရပ်နားမည်
              </button>
            ) : (
              <button 
                onClick={startMeeting}
                disabled={status === MeetingStatus.PROCESSING}
                className="bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-300 text-white px-6 py-2 rounded-full font-medium transition-colors flex items-center gap-2 shadow-lg shadow-indigo-100"
              >
                အစည်းအဝေး စတင်မည်
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl mx-auto w-full grid grid-cols-1 md:grid-cols-3 gap-6 p-6 overflow-hidden">
        {/* Left Column: Live Transcription */}
        <div className="md:col-span-2 flex flex-col bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden h-[calc(100vh-160px)]">
          <div className="p-5 border-b border-slate-100 flex justify-between items-center bg-white">
            <h2 className="font-bold text-slate-800 flex items-center gap-2">
               <span className="w-2 h-2 rounded-full bg-indigo-500"></span>
               တိုက်ရိုက် မှတ်တမ်း
            </h2>
          </div>
          
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {chunks.length === 0 && status === MeetingStatus.IDLE && (
              <div className="h-full flex flex-col items-center justify-center text-slate-400 text-center animate-in fade-in zoom-in duration-700">
                <div className="w-24 h-24 bg-indigo-50 rounded-full flex items-center justify-center mb-6">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-10 w-10 text-indigo-200" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                  </svg>
                </div>
                <h3 className="text-slate-800 font-bold text-lg">အစည်းအဝေး စတင်ရန် အသင့်ဖြစ်ပါသည်</h3>
                <p className="max-w-xs mt-2 text-sm leading-relaxed">မိုက်ခရိုဖုန်းကို အသုံးပြု၍ မြန်မာဘာသာစကားဖြင့် တိုက်ရိုက် စာသားပြောင်းပေးမည်ဖြစ်သည်</p>
              </div>
            )}

            {chunks.map((chunk, idx) => (
              <div key={idx} className="flex gap-4 group animate-in slide-in-from-left-4 duration-300">
                <div className="flex-shrink-0 w-10 h-10 rounded-2xl bg-indigo-50 flex items-center justify-center text-indigo-600 font-bold text-xs border border-indigo-100">
                  {chunk.speaker.charAt(0)}
                </div>
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className="font-bold text-sm text-slate-900">{chunk.speaker}</span>
                    <span className="text-[10px] text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">{chunk.timestamp.toLocaleTimeString()}</span>
                  </div>
                  <p className="text-slate-700 leading-relaxed bg-slate-50 p-4 rounded-2xl rounded-tl-none border border-slate-100 group-hover:bg-indigo-50/30 group-hover:border-indigo-100 transition-all">
                    {chunk.text}
                  </p>
                </div>
              </div>
            ))}
            
            {status === MeetingStatus.RECORDING && (
              <div className="flex gap-3 items-center p-4 bg-indigo-50/50 rounded-2xl text-indigo-600 italic text-xs animate-pulse">
                <div className="flex gap-1">
                  <span className="w-1.5 h-1.5 bg-indigo-400 rounded-full animate-bounce"></span>
                  <span className="w-1.5 h-1.5 bg-indigo-400 rounded-full animate-bounce delay-100"></span>
                  <span className="w-1.5 h-1.5 bg-indigo-400 rounded-full animate-bounce delay-200"></span>
                </div>
                စကားသံကို နားထောင်နေသည်...
              </div>
            )}
          </div>
        </div>

        {/* Right Column: AI Output */}
        <div className="flex flex-col gap-6 overflow-y-auto h-[calc(100vh-160px)]">
          
          {status === MeetingStatus.RECORDING && (
            <div className="bg-white rounded-3xl border border-indigo-100 shadow-xl shadow-indigo-100/20 overflow-hidden flex flex-col min-h-[300px] animate-in slide-in-from-right-4 duration-500">
              <div className="p-5 bg-gradient-to-r from-indigo-600 to-indigo-800 text-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                  <h3 className="font-bold">ကိုယ်ပိုင် မှတ်စုများ</h3>
                </div>
                <span className="text-[10px] bg-white/20 px-2 py-1 rounded-full">Auto-saving</span>
              </div>
              <textarea
                className="flex-1 p-6 resize-none focus:ring-0 border-none text-slate-700 placeholder:text-slate-300 text-sm bg-indigo-50/10 leading-relaxed"
                placeholder="အရေးကြီးသော အချက်များကို ဤနေရာတွင် ရေးမှတ်နိုင်ပါသည်။"
                value={personalNotes}
                onChange={(e) => setPersonalNotes(e.target.value)}
              ></textarea>
            </div>
          )}

          {status === MeetingStatus.PROCESSING ? (
            <div className="bg-white rounded-3xl p-10 border border-slate-200 shadow-sm flex flex-col items-center justify-center space-y-8 animate-in zoom-in duration-300">
              <div className="relative">
                <div className="w-24 h-24 border-4 border-slate-100 border-t-indigo-600 rounded-full animate-spin"></div>
                <div className="absolute inset-0 flex items-center justify-center">
                   <div className="w-12 h-12 bg-indigo-50 rounded-full flex items-center justify-center animate-pulse">
                     <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 text-indigo-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                       <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                     </svg>
                   </div>
                </div>
              </div>
              
              <div className="w-full space-y-3">
                <div className="flex justify-between text-[10px] font-bold text-slate-400 uppercase tracking-widest px-1">
                  <span>ANALYZING CONTENT</span>
                  <span>{Math.round(processingProgress)}%</span>
                </div>
                <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden p-0.5">
                  <div 
                    className="h-full bg-indigo-600 transition-all duration-700 ease-out rounded-full shadow-[0_0_12px_rgba(79,70,229,0.3)]"
                    style={{ width: `${processingProgress}%` }}
                  ></div>
                </div>
              </div>
              
              <div className="text-center">
                <p className="text-slate-800 font-bold text-lg">
                  {PROCESSING_MESSAGES[processingMsgIdx]}
                </p>
                <p className="text-xs text-slate-400 mt-2 font-medium">မြန်မာ AI မှ ခွဲခြမ်းစိတ်ဖြာနေပါသည်</p>
              </div>
            </div>
          ) : summary ? (
            <div className="space-y-6 animate-in slide-in-from-bottom-4 duration-500">
              {/* Overview Card */}
              <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="p-5 bg-indigo-50/50 border-b border-indigo-100 flex justify-between items-center">
                  <h3 className="font-bold text-indigo-900 flex items-center gap-2">
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
                    </svg>
                    ခြုံငုံသုံးသပ်ချက်
                  </h3>
                  <button onClick={downloadPdf} disabled={isExporting} className="bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] px-4 py-2 rounded-full font-bold shadow-sm active:scale-95 transition-all">
                    PDF ဒေါင်းလုဒ်
                  </button>
                </div>
                <div className="p-6 space-y-6">
                  <div className="flex flex-wrap gap-2">
                    <span className="px-3 py-1 bg-indigo-100 text-indigo-700 rounded-full text-[10px] font-bold flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 bg-indigo-500 rounded-full"></span>
                      Tone: {summary.sentiment}
                    </span>
                    {summary.tags.map((t, i) => (
                      <span key={i} className="px-3 py-1 bg-slate-100 text-slate-500 rounded-full text-[10px] font-bold">#{t}</span>
                    ))}
                  </div>
                  <div>
                    <h4 className="text-xl font-bold text-slate-900 mb-2">{summary.title}</h4>
                    <p className="text-slate-600 leading-relaxed text-sm italic">{summary.summary}</p>
                  </div>
                </div>
                
                {/* Feedback */}
                <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
                  <span className="text-[10px] font-bold text-slate-400">FEEDBACK?</span>
                  <div className="flex gap-2">
                    {feedback ? (
                      <span className="text-[10px] font-bold text-indigo-600">Thanks!</span>
                    ) : (
                      <div className="flex gap-2">
                         <button onClick={() => handleFeedback('up')} className="p-1.5 bg-white border border-slate-200 rounded-lg hover:text-green-600"><svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path d="M14 10h4.764a2 2 0 011.789 2.894l-3.5 7A2 2 0 0115.263 21h-4.017c-.163 0-.326-.02-.485-.06L7 20m7-10V5a2 2 0 00-2-2h-.095c-.5 0-.905.405-.905.905 0 .714-.211 1.412-.608 2.006L7 11v9m7-10h-2M7 20H5a2 2 0 01-2-2v-6a2 2 0 012-2h2.5" strokeWidth={2} /></svg></button>
                         <button onClick={() => handleFeedback('down')} className="p-1.5 bg-white border border-slate-200 rounded-lg hover:text-red-600"><svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path d="M10 14H5.236a2 2 0 01-1.789-2.894l3.5-7A2 2 0 018.737 3h4.018c.163 0 .326.02.485.06L17 4m-7 10v5a2 2 0 002 2h.095c.5 0 .905-.405.905-.905 0-.714.211-1.412.608-2.006L17 13V4m-7 10h2m7 4h2a2 2 0 002-2v-6a2 2 0 00-2-2h-2.5" strokeWidth={2} /></svg></button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Ideas Card */}
              <div className="bg-gradient-to-br from-amber-600 to-amber-700 rounded-3xl p-6 text-white shadow-lg shadow-amber-200">
                <div className="flex items-center gap-2 mb-4">
                  <div className="w-8 h-8 bg-white/20 rounded-full flex items-center justify-center">
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                    </svg>
                  </div>
                  <h3 className="font-bold">AI ဆန်းသစ်တီထွင်မှု အကြံပြုချက်များ</h3>
                </div>
                <ul className="space-y-3">
                  {summary.recommendations.map((idea, i) => (
                    <li key={i} className="flex gap-3 text-sm leading-relaxed bg-white/10 p-3 rounded-2xl border border-white/10">
                      <span className="font-bold">💡</span>
                      {idea}
                    </li>
                  ))}
                </ul>
              </div>

              {/* Action Items */}
              <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6">
                <h3 className="font-bold text-slate-800 mb-4 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-green-500"></span>
                  ရှေ့ဆက်လုပ်ငန်းစဉ်များ
                </h3>
                <div className="space-y-3">
                   {summary.actionItems.map((item, i) => (
                     <div key={i} className="flex gap-4 items-start p-4 bg-green-50/50 rounded-2xl border border-green-100/50">
                        <span className="text-xs font-bold text-green-700 bg-green-100 w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0">
                          {i+1}
                        </span>
                        <p className="text-sm text-slate-700">{item}</p>
                     </div>
                   ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-3xl p-10 border border-dashed border-slate-300 flex flex-col items-center justify-center text-center space-y-4 opacity-60 grayscale h-full">
              <div className="w-20 h-20 bg-slate-50 rounded-3xl flex items-center justify-center text-slate-200">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-10 w-10" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              </div>
              <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">Awaiting Meeting End</p>
            </div>
          )}
        </div>
      </main>

      {/* Footer */}
      <footer className="p-4 text-center text-[10px] text-slate-400 border-t border-slate-100 bg-white font-medium tracking-wide">
        &copy; {new Date().getFullYear()} MYANMAR AI MEETING ASSISTANT • BUILT WITH GEMINI 2.5 FLASH
      </footer>
    </div>
  );
};

export default App;
