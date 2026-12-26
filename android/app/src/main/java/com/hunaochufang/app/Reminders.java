package com.hunaochufang.app;

import android.app.*;
import android.content.*;
import org.json.*;
import java.time.*;
import java.util.*;

public final class Reminders extends BroadcastReceiver {
    private static final String CHANNEL = "meal_reminders";
    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("reminders", Context.MODE_PRIVATE);
    }
    private static PendingIntent pending(Context c, long at) {
        Intent i = new Intent(c, Reminders.class).setAction("com.hunaochufang.app.MEAL").putExtra("at",at);
        return PendingIntent.getBroadcast(c, 11, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
    static synchronized void configure(Context c, String json) {
        try {
            JSONObject config = new JSONObject(json);
            prefs(c).edit().putString("config",json).apply();
            schedule(c, config);
        } catch (JSONException | DateTimeException ignored) { }
    }
    private static boolean matches(JSONObject a, ZonedDateTime t) throws JSONException {
        JSONArray days=a.getJSONArray("days");
        for(int i=0;i<days.length();i++) if(days.getInt(i)==t.getDayOfWeek().getValue()%7) return true;
        return false;
    }
    private static void schedule(Context c, JSONObject config) throws JSONException {
        AlarmManager manager=c.getSystemService(AlarmManager.class);
        JSONArray items=config.getJSONArray("items");
        ZonedDateTime now=ZonedDateTime.now();
        long next=Long.MAX_VALUE;
        for(int i=0;i<items.length();i++) {
            JSONObject a=items.getJSONObject(i);
            LocalTime time=LocalTime.parse(a.getString("time"));
            for(int j=0;j<=7;j++) {
                ZonedDateTime t=now.plusDays(j).with(time);
                if(t.isAfter(now)&&matches(a,t)) { next=Math.min(next,t.toInstant().toEpochMilli()); break; }
            }
        }
        if(next==Long.MAX_VALUE) manager.cancel(pending(c,0));
        else manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,pending(c,next));
    }
    static void show(Context c, int id, String title, String note) {
        NotificationManager manager=c.getSystemService(NotificationManager.class);
        if(!manager.areNotificationsEnabled()) return;
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,"厨房与饮食提醒",NotificationManager.IMPORTANCE_DEFAULT));
        Intent launch=new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        Notification n=new Notification.Builder(c,CHANNEL)
            .setSmallIcon(R.drawable.ic_reminder).setContentTitle(title).setContentText(note)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(c,0,launch,PendingIntent.FLAG_IMMUTABLE)).build();
        try { manager.notify(id,n); } catch(SecurityException ignored) { }
    }
    @Override public void onReceive(Context c, Intent intent) {
        try {
            JSONObject config=new JSONObject(prefs(c).getString("config","{}"));
            JSONArray items=config.getJSONArray("items");
            long at=intent.getLongExtra("at",0);
            ZonedDateTime now=ZonedDateTime.now();
            if(at>0) for(int i=0;i<items.length();i++){
                JSONObject a=items.getJSONObject(i);
                ZonedDateTime time=now.with(LocalTime.parse(a.getString("time")));
                if(!matches(a,time)||time.isAfter(now)||time.toInstant().toEpochMilli()<at) continue;
                String note="打开胡闹厨房看看吧";
                if(a.optBoolean("energy")) note=config.optString("date").equals(now.toLocalDate().toString())?
                    config.optString("note"):"打开手账查看今天的热量预算";
                show(c,100+i,a.getString("title"),note);
            }
            schedule(c,config);
        } catch(JSONException | DateTimeException ignored) { }
    }
}
