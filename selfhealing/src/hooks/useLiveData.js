// import { useCallback, useEffect, useState } from "react";
// export default function useLiveData(loader, interval = 10000) {
//   const [data,setData]=useState(null); const [error,setError]=useState(""); const [loading,setLoading]=useState(true);
//   const refresh=useCallback(async()=>{try{const result=await loader();setData(result);setError("");}catch(e){setError(e.message);}finally{setLoading(false);}},[loader]);
//   useEffect(()=>{refresh();const timer=setInterval(refresh,interval);return()=>clearInterval(timer);},[refresh,interval]);
//   return {data,error,loading,refresh};
// }

import { useCallback, useEffect, useState } from "react";

export default function useLiveData(loader, interval = 10000) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const result = await loader();

      setData(result);
      setError("");
    } catch (err) {
      setError(
        err?.message || "Unable to load live data."
      );
    } finally {
      setLoading(false);
    }
  }, [loader]);

  useEffect(() => {
    let active = true;
    let requestRunning = false;

    const loadData = async () => {
      if (requestRunning) return;

      requestRunning = true;

      try {
        const result = await loader();

        if (!active) return;

        setData(result);
        setError("");
      } catch (err) {
        if (!active) return;

        setError(
          err?.message || "Unable to load live data."
        );
      } finally {
        requestRunning = false;

        if (active) {
          setLoading(false);
        }
      }
    };

    loadData();

    const timer = setInterval(loadData, interval);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [loader, interval]);

  return {
    data,
    error,
    loading,
    refresh,
  };
}
