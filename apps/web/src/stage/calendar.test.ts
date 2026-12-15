import {describe,it,expect} from 'vitest';
import {YEAR_FLOW,type YearStatus,type WorldClock} from '@wuyu/shared';
import {calendarStatus,dialDistance,isDusk,segmentOfYear} from './calendar.ts';

const status:YearStatus={...YEAR_FLOW,mode:'formal',year:1,nextYear:2,seasonIndex:0,season:0,tz:'Asia/Shanghai',dayBoundaryHour:4,
  realDayKey:'2026-12-14',lastAdvanceLocalDay:'2026-12-14',lastAdvanceJobId:'job',locked:true,reason:'daily_quota',
  nextUnlockAt:'2026-12-14T20:00:00.000Z'};
const clock:WorldClock={...YEAR_FLOW,year:1,seasonIndex:0,season:0,shichen:0,solarTerm:0,dayInSeason:1,eraName:'天衍',
  updatedAt:'2026-12-14T17:00:00.000Z',lastAdvanceLocalDay:null};

describe('年流速与时辰',()=>{
  it('uses the server date and save timezone, including western DST, without inventing a formal quota',()=>{
    expect(calendarStatus('formal',status)).toMatchObject({available:false,when:expect.stringContaining('04:00')});
    expect(calendarStatus('formal',{...status,tz:'America/New_York',nextUnlockAt:'2026-06-01T08:00:00Z'}).when).toContain('04:00');
    expect(calendarStatus('formal',{...status,reason:'clock_rollback'}).caption).toContain('时钟');
    expect(calendarStatus('formal',{...status,locked:false,reason:null,nextUnlockAt:null}).available).toBe(true);
    expect(calendarStatus('formal',undefined).available).toBeUndefined();
    expect(calendarStatus('sandbox',status).available).toBe(true);
  });
  it('uses baseline quarters for dials even when the scene is in another season',()=>{
    expect(dialDistance('-2','years',9)).toEqual({seasons:-8,target:1});
    expect(dialDistance('-2','seasons',2)).toEqual({seasons:-2,target:0});
    expect(dialDistance('3','years',1)).toEqual({seasons:12,target:13});
    for(const v of ['0','','-0','-2','0.5','1e2','Infinity','9007199254740991'])expect(dialDistance(v,'years',1)).toBeNull();
  });
  it('places each solar term on the dial without advancing the formal year',()=>{
    for(let i=0;i<24;i++) {
      const scene={...clock,season:Math.floor(i/6) as WorldClock['season'],dayInSeason:1+(i%6)*15,solarTerm:i};
      expect(segmentOfYear(scene)).toBeCloseTo(i/24);
    }
    expect(isDusk({...clock,shichen:2})).toBe(true);
    expect(isDusk({...clock,shichen:3})).toBe(false);
    expect(isDusk({...clock,shichen:9})).toBe(false);
    expect(isDusk({...clock,shichen:10})).toBe(true);
  });
});
